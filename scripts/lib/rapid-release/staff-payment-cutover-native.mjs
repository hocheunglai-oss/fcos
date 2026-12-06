import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { requireCondition } from './contract.mjs';
import { exactStaffPaymentActivation, staffPaymentJobName, staffPaymentFinanceTimezone } from './staff-payment-cutover-policy.mjs';

const org = fcosSalesforceEnvironment('production');
const settingObject = 'Fcos_Trading_FX_Setting__c';
const field = 'Staff_Payment_FX_Enabled__c';
const className = 'FcosStaffPaymentRateReconciliation';
const settlement = 'Fcos_Trading_FX_Settlement';
const id = /^[A-Za-z0-9]{18}$/u;
const active = new Set(['WAITING', 'ACQUIRED', 'EXECUTING', 'BLOCKED']);
const code = 'STAFF_PAYMENT_NATIVE_CUTOVER_UNVERIFIED';
const settingsFields = 'Id, SetupOwnerId, Enabled__c, Cash_Enabled__c, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c, ' + field;
const settingQuery = `SELECT ${settingsFields} FROM ${settingObject} WHERE SetupOwnerId = '${org.orgId}' LIMIT 2`;

function actorMatches(users, grants, activation) {
  const [user] = users;
  requireCondition(exactStaffPaymentActivation(activation) && users.length === 1
    && user.Id === activation.financeActorId && user.Username === org.username && user.IsActive === true
    && user.TimeZoneSidKey === staffPaymentFinanceTimezone && user.Profile?.PermissionsAuthorApex === true
    && grants.length === 1 && grants[0].AssigneeId === user.Id && grants[0].IsActive === true
    && grants[0].PermissionSet?.Name === settlement, code);
}

function settings(rows) {
  const [row] = rows;
  requireCondition(rows.length === 1 && id.test(row.Id) && row.SetupOwnerId === org.orgId
    && row.Valuation_V2_Enabled__c === true && row.Valuation_V2_Entry_Enabled__c === true
    && [row.Enabled__c, row.Cash_Enabled__c, row[field]].every(value => typeof value === 'boolean'), code);
  return { recordId: row.Id, legacyFx: row.Enabled__c, legacyCash: row.Cash_Enabled__c,
    valuation: row.Valuation_V2_Enabled__c, entry: row.Valuation_V2_Entry_Enabled__c, staffPayment: row[field] };
}

export function reviewedStaffPaymentSchedule(jobs, activation, now = Date.now()) {
  requireCondition(Array.isArray(jobs) && jobs.length <= 1, code);
  if (jobs.length === 0) return null;
  const [job] = jobs;
  requireCondition(id.test(job.Id) && job.CronJobDetail?.Name === staffPaymentJobName
    && job.CronJobDetail?.JobType === '7' && job.OwnerId === activation.financeActorId
    && job.CreatedById === activation.financeActorId && job.TimeZoneSidKey === staffPaymentFinanceTimezone
    && job.CronExpression === activation.cronExpression && active.has(job.State)
    && Number.isFinite(Date.parse(job.NextFireTime)) && Date.parse(job.NextFireTime) > now, code);
  return { id: job.Id, ownerId: job.OwnerId, cronExpression: job.CronExpression,
    timezone: job.TimeZoneSidKey, nextFireTime: job.NextFireTime, state: job.State };
}

function activationApex(activation, current, operation) {
  const checks = `
    System.assertEquals((Id)'${org.orgId}', UserInfo.getOrganizationId());
    System.assertEquals((Id)'${activation.financeActorId}', UserInfo.getUserId());
    System.assertEquals(false, [SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);
    System.assertEquals('${staffPaymentFinanceTimezone}', UserInfo.getTimeZone().getID());
    System.assert(FeatureManagement.checkPermission('${settlement}'));
    ${settingObject} setting = [SELECT ${settingsFields} FROM ${settingObject}
      WHERE Id = '${current.settings.recordId}' AND SetupOwnerId = '${org.orgId}' FOR UPDATE];
    System.assertEquals(${current.settings.legacyFx}, setting.Enabled__c);
    System.assertEquals(${current.settings.legacyCash}, setting.Cash_Enabled__c);
    System.assertEquals(true, setting.Valuation_V2_Enabled__c);
    System.assertEquals(true, setting.Valuation_V2_Entry_Enabled__c);
    System.assertEquals(false, setting.${field});
    Set<Id> relatedCron = new Set<Id>();
    for (AsyncApexJob job : [SELECT CronTriggerId FROM AsyncApexJob
      WHERE JobType = 'ScheduledApex' AND ApexClass.Name = '${className}' AND CronTriggerId != null LIMIT 1001]) {
      relatedCron.add(job.CronTriggerId);
    }
    System.assert(relatedCron.size() <= 1000);
    List<CronTrigger> jobs = [SELECT Id, OwnerId, CreatedById, CronExpression, TimeZoneSidKey, State
      FROM CronTrigger WHERE State NOT IN ('COMPLETE', 'DELETED')
      AND (CronJobDetail.Name = '${staffPaymentJobName}' OR Id IN :relatedCron) LIMIT 2];
  `;
  if (operation === 'schedule') return checks + `
    System.assertEquals(0, jobs.size());
    Id scheduled = System.schedule('${staffPaymentJobName}', '${activation.cronExpression}', new ${className}());
    System.debug(LoggingLevel.ERROR, 'FCOS_STAFF_PAYMENT_SCHEDULE_ID=' + String.valueOf(scheduled));
  `;
  requireCondition(operation === 'enable' && id.test(current.schedule?.id || ''), code);
  return checks + `
    System.assertEquals(1, jobs.size());
    System.assertEquals((Id)'${current.schedule.id}', jobs[0].Id);
    System.assertEquals((Id)'${activation.financeActorId}', jobs[0].OwnerId);
    System.assertEquals((Id)'${activation.financeActorId}', jobs[0].CreatedById);
    System.assertEquals('${activation.cronExpression}', jobs[0].CronExpression);
    System.assertEquals('${staffPaymentFinanceTimezone}', jobs[0].TimeZoneSidKey);
    System.assert(new Set<String>{'WAITING','ACQUIRED','EXECUTING','BLOCKED'}.contains(jobs[0].State));
    setting.${field} = true;
    update setting;
  `;
}

/** A protected caller owns intent and exact authorization; this adapter only touches the reviewed setting and job. */
export async function withStaffPaymentCutoverNative({ activation, env = process.env, cwd = process.cwd(), execute = execFileSync,
  authenticate = authenticateHostedSalesforce, makeSalesforce = cliSalesforceProvider }, work) {
  requireCondition(exactStaffPaymentActivation(activation), code);
  const directory = mkdtempSync(join(tmpdir(), 'fcos-staff-payment-cutover-'));
  try {
    const cliEnv = authenticate({ directory, cwd, env, requireMirrorCredential: false, onlyProductionForSigningRead: true });
    const identity = await makeSalesforce({ cwd, commandEnvironment: cliEnv }).verifyIdentity(org);
    requireCondition(identity.username === org.username && identity.instanceUrl === org.instanceUrl, code);
    function run(args) {
      const result = JSON.parse(execute('sf', [...args, '--target-org', org.alias, '--json'], {
        cwd, env: cliEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 25_000, maxBuffer: 262144,
      }));
      requireCondition(result.status === 0, code);
      return result.result;
    }
    const query = soql => {
      const result = run(['data', 'query', '--api-version', '67.0', '--query', soql]);
      requireCondition(result?.done === true && !result.nextRecordsUrl && Array.isArray(result.records)
        && result.records.length === result.totalSize, code);
      return result.records;
    };
    const actorId = activation.financeActorId;
    function verifyActor() {
      actorMatches(query(`SELECT Id, IsActive, Username, TimeZoneSidKey, Profile.PermissionsAuthorApex FROM User WHERE Id = '${actorId}' LIMIT 2`),
        query(`SELECT AssigneeId, IsActive, PermissionSet.Name FROM PermissionSetAssignment WHERE AssigneeId = '${actorId}'
          AND PermissionSet.Name = '${settlement}' LIMIT 2`), activation);
      return true;
    }
    function read() {
      verifyActor();
      const matches = query(`SELECT CronTriggerId FROM AsyncApexJob WHERE JobType = 'ScheduledApex'
        AND ApexClass.Name = '${className}' AND CronTriggerId != null LIMIT 1001`);
      const related = [...new Set(matches.map(row => row.CronTriggerId))];
      requireCondition(matches.length <= 1000 && related.every(value => id.test(value)), code);
      const jobs = query(`SELECT Id, OwnerId, CreatedById, CronExpression, TimeZoneSidKey, State, NextFireTime,
        CronJobDetail.Name, CronJobDetail.JobType FROM CronTrigger WHERE State NOT IN ('COMPLETE', 'DELETED')
        AND (CronJobDetail.Name = '${staffPaymentJobName}'${related.length ? ` OR Id IN ('${related.join("','")}')` : ''}) LIMIT 2`);
      const schedule = reviewedStaffPaymentSchedule(jobs, activation);
      return { orgId: org.orgId, actorId, settings: settings(query(settingQuery)),
        schedule: schedule && { ...schedule, classVerified: related.includes(schedule.id) } };
    }
    function submit(operation, current) {
      requireCondition(current?.orgId === org.orgId && current.actorId === actorId && id.test(current.settings?.recordId || '')
        && current.settings.staffPayment === false && (operation === 'schedule' ? current.schedule === null : Boolean(current.schedule)), code);
      const file = join(directory, operation + '.apex');
      writeFileSync(file, activationApex(activation, current, operation), { flag: 'wx', mode: 0o600 });
      const response = run(['apex', 'run', '--file', file]);
      requireCondition(response?.compiled === true && response.success === true, code);
      if (operation === 'schedule') {
        const markers = [...String(response.logs).matchAll(/\|USER_DEBUG\|\[\d+\]\|ERROR\|FCOS_STAFF_PAYMENT_SCHEDULE_ID=([A-Za-z0-9]{18})\r?$/gmu)];
        requireCondition(markers.length === 1, code);
        return { scheduleId: markers[0][1] };
      }
      return { enabled: true };
    }
    return await work({ verifyActor, read, submit });
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
