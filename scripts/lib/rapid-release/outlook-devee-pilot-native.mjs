import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { deleteOnly, installOnly, readOutlookPilotPackage } from './outlook-devee-pilot-package.mjs';

const org = fcosSalesforceEnvironment('devee');
const originalBridge = 'FCOSNominationFilingRest';
const pilotTests = 'FCOSOutlookDeveePilotTest';
const existingTests = 'FCOSNominationFilingRestTest';
const pilotObject = 'FCOS_Outlook_Pilot_Scope';
const pilotPermissionSet = 'FCOS_Outlook_Pilot_Test_Data';
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function outlookDeveePilotDeployArgs(phase, archive, checkOnly) {
  check(['install', 'restore'].includes(phase) && typeof checkOnly === 'boolean',
    'OUTLOOK_DEVEE_PACKAGE_SUBMIT_REFUSED');
  return ['project', 'deploy', 'start', '--metadata-dir', archive, '--single-package', '--api-version', '67.0',
    '--test-level', 'RunSpecifiedTests', '--tests', existingTests,
    // The hash-pinned restore manifest removes only the isolated pilot metadata.
    // A soft-deleted scope object still appears in the Tooling inventory.
    ...(phase === 'restore' ? ['--purge-on-delete'] : ['--tests', pilotTests]),
    ...(checkOnly ? ['--dry-run'] : []), '--async'];
}

export function verifyOutlookPilotNativeReport(report, id, { phase, checkOnly, submittedAt }) {
  const expectedTests = phase === 'install' ? [pilotTests, existingTests] : [existingTests];
  check(report.id === id && report.checkOnly === checkOnly && report.done === true
    && report.success === true && report.status === 'Succeeded' && report.rollbackOnError === true
    && Number(report.numberComponentErrors) === 0 && Number(report.numberTestErrors) === 0
    && Date.parse(report.createdDate) >= Date.parse(submittedAt) - 30000,
  'OUTLOOK_DEVEE_NATIVE_REPORT_REQUIRED');
  const components = (report.details?.componentSuccesses ?? []).filter(row =>
    !(row.componentType === '' && ['package.xml', 'destructiveChangesPost.xml'].includes(row.fullName)));
  check(components.every(row => row.success === true), 'OUTLOOK_DEVEE_NATIVE_COMPONENT_FAILED');
  const written = components.filter(row => !row.deleted).map(row => row.componentType + ':' + row.fullName).sort();
  const removed = components.filter(row => row.deleted).map(row => row.componentType + ':' + row.fullName).sort();
  check(new Set(removed).size === removed.length, 'OUTLOOK_DEVEE_NATIVE_COMPONENT_SCOPE_CHANGED');
  if (phase === 'install') {
    check(same(written, installOnly) && removed.length === 0, 'OUTLOOK_DEVEE_NATIVE_COMPONENT_SCOPE_CHANGED');
  } else {
    const children = installOnly.filter(id => id.startsWith('CustomField:'));
    check(same(written, ['ApexClass:' + originalBridge]) && deleteOnly.every(id => removed.includes(id))
      && removed.every(id => deleteOnly.includes(id) || children.includes(id)),
    'OUTLOOK_DEVEE_NATIVE_COMPONENT_SCOPE_CHANGED');
  }
  const methods = report.details?.runTestResult?.successes ?? [];
  check(expectedTests.every(name => methods.some(row => row.name === name))
    && (phase === 'restore' || ['filesSyntheticEmailBodyPdfThroughPublicWrapper', 'filesSyntheticNominationThroughPublicWrapper',
      'rollsBackNativeBodyFixture', 'rollsBackNativeAttachmentFixture']
      .every(method => methods.some(row => row.name === pilotTests && row.methodName === method))),
  'OUTLOOK_DEVEE_NATIVE_TEST_COVERAGE_CHANGED');
  return { reportDigest: digest({ id, checkOnly, written, removed, methods, createdDate: report.createdDate }) };
}

export function createOutlookPilotNative({ root, cwd, commandEnvironment, command = 'sf' }) {
  function sf(args, timeout = 60000) {
    const raw = execFileSync(command, [...args, '--target-org', org.alias, '--json'], {
      cwd, env: commandEnvironment, timeout, maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    const result = JSON.parse(raw);
    check(result.status === 0 && result.result, 'OUTLOOK_DEVEE_CLI_REFUSED');
    return result.result;
  }

  const query = (soql, tooling = false) => {
    const result = sf(['data', 'query', '--query', soql, '--api-version', '67.0',
      ...(tooling ? ['--use-tooling-api'] : [])]);
    check(result.done === true && result.totalSize === result.records?.length, 'OUTLOOK_DEVEE_NATIVE_READ_REQUIRED');
    return result.records;
  };
  const requireEnvironment = target => check(target?.orgId === org.orgId && target.alias === org.alias
    && target.username === org.username && target.key === 'devee' && target.isSandbox === true,
  'OUTLOOK_DEVEE_NATIVE_TARGET_REFUSED');
  function verifyIdentity(target) {
    requireEnvironment(target);
    const display = sf(['org', 'display']);
    const rows = query('SELECT Id, IsSandbox FROM Organization LIMIT 1');
    check(display.id === org.orgId && display.username === org.username && display.instanceUrl === org.instanceUrl
      && rows.length === 1 && rows[0].Id === org.orgId && rows[0].IsSandbox === true, 'OUTLOOK_DEVEE_NATIVE_TARGET_REFUSED');
  }

  function readInventory(target) {
    verifyIdentity(target);
    const classes = query("SELECT Name,Body,Status,ApiVersion FROM ApexClass WHERE Name IN ('" + originalBridge
      + "','" + pilotTests + "')", true);
    const bridges = classes.filter(row => row.Name === originalBridge);
    check(bridges.length === 1 && bridges[0].Status === 'Active' && bridges[0].ApiVersion === 67,
      'OUTLOOK_DEVEE_NATIVE_BRIDGE_REQUIRED');
    const guard = query("SELECT Body,Status FROM ApexTrigger WHERE Name='FCOSNominationReceiptGuard'", true);
    check(guard.length === 1 && guard[0].Status === 'Active'
      && digest(Buffer.from(guard[0].Body.replace(/\r\n/g, '\n').replace(/\n$/, '')))
        === 'e2aec16077255d47491e7d99c3508b5c9a6292e1103a1fa4a3b92bc44492b60b',
    'OUTLOOK_DEVEE_IMMUTABLE_RECEIPT_GUARD_CHANGED');
    const objects = query("SELECT Id FROM CustomObject WHERE DeveloperName='" + pilotObject + "'", true);
    const permission = query("SELECT Id FROM PermissionSet WHERE Name='" + pilotPermissionSet + "'");
    const temporaryPresent = [
      ...classes.filter(row => row.Name === pilotTests).map(() => 'ApexClass:' + pilotTests),
      ...objects.map(() => 'CustomObject:' + pilotObject + '__c'),
      ...permission.map(() => 'PermissionSet:' + pilotPermissionSet),
    ];
    const bridgeDigest = digest(Buffer.from(bridges[0].Body.replace(/\r\n/g, '\n').replace(/\n$/, '')));
    return { orgId: org.orgId, isSandbox: true, bridgeDigest, temporaryPresent };
  }

  const scopeObject = pilotObject + '__c';
  const scopeFields = ['Id', 'Name', 'Organization_Id__c', 'Actor_Id__c', 'File_SHA256__c',
    'Stem_Digest__c', 'Expires_At__c', 'Nomination_Id__c'];

  function enrollmentProvider(target, pilotId) {
    requireEnvironment(target);
    check(/^005[A-Za-z0-9]{15}$/.test(pilotId), 'OUTLOOK_DEVEE_CASE_ACTOR_INVALID');
    return {
      readIdentity() {
        verifyIdentity(target);
        const admins = query("SELECT Id,IsActive,Profile.PermissionsModifyAllData FROM User WHERE Username='" + org.username + "'");
        check(admins.length === 1, 'OUTLOOK_DEVEE_NATIVE_TARGET_REFUSED');
        return { orgId: org.orgId, isSandbox: true, username: org.username, instanceUrl: org.instanceUrl,
          active: admins[0].IsActive, isAdmin: admins[0].Profile.PermissionsModifyAllData };
      },
      readPilot() {
        const [actor] = query("SELECT Id,Username,IsActive,Profile.PermissionsModifyAllData,Profile.PermissionsViewAllData"
          + " FROM User WHERE Id='" + pilotId + "'");
        if (!actor) return null;
        const assignments = query("SELECT PermissionSet.Name,PermissionSet.PermissionsModifyAllData,PermissionSet.PermissionsViewAllData"
          + " FROM PermissionSetAssignment WHERE AssigneeId='" + pilotId + "' AND IsActive=true");
        check(['FCOS_Nomination_Filing', 'FCOS_Outlook_Pilot_Test_Data'].every(name =>
          assignments.some(row => row.PermissionSet.Name === name))
          && actor.Profile.PermissionsModifyAllData === false && actor.Profile.PermissionsViewAllData === false
          && assignments.every(row => row.PermissionSet.PermissionsModifyAllData === false && row.PermissionSet.PermissionsViewAllData === false),
        'OUTLOOK_DEVEE_CASE_ACTOR_PERMISSIONS_INVALID');
        return { id: actor.Id, username: actor.Username, active: actor.IsActive, isAdmin: false };
      },
      readBridgeDigest: () => readInventory(target).bridgeDigest,
      readScopes() {
        const records = query('SELECT ' + scopeFields.join(',') + ' FROM ' + scopeObject + ' LIMIT 2');
        for (const row of records) if (row.Expires_At__c) row.Expires_At__c = new Date(row.Expires_At__c).toISOString();
        return { done: true, records, totalSize: records.length };
      },
      createScope(fields) {
        check(Object.keys(fields).length === 7 && fields.Name === 'RollbackPilot' && fields.Organization_Id__c === org.orgId
          && fields.Actor_Id__c === pilotId && fields.Nomination_Id__c === null
          && /^[a-f0-9]{64}$/.test(fields.File_SHA256__c) && /^[a-f0-9]{64}$/.test(fields.Stem_Digest__c)
          && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fields.Expires_At__c)
          && Date.parse(fields.Expires_At__c) > Date.now() && Date.parse(fields.Expires_At__c) <= Date.now() + 900000,
        'OUTLOOK_DEVEE_CASE_SCOPE_INVALID');
        const values = scopeFields.filter(key => key !== 'Id' && key !== 'Nomination_Id__c')
          .map(key => key + '=' + fields[key]).join(' ');
        const result = sf(['data', 'create', 'record', '--sobject', scopeObject, '--values', values]);
        return { id: result.id, success: result.success };
      },
      deleteScope(id) {
        check(/^[A-Za-z0-9]{18}$/.test(id), 'OUTLOOK_DEVEE_CASE_SCOPE_INVALID');
        const result = sf(['data', 'delete', 'record', '--sobject', scopeObject, '--record-id', id]);
        return { id: result.id, success: result.success };
      },
    };
  }

  function preparePilotAccessApex(target, source) {
    requireEnvironment(target);
    check(typeof source === 'string' && source.length > 0 && source.length < 16000, 'OUTLOOK_PILOT_ACCESS_SOURCE_INVALID');
    const directory = mkdtempSync(join(tmpdir(), 'fcos-outlook-devee-access-'));
    const file = join(directory, 'access.apex');
    const sourceDigest = digest(Buffer.from(source));
    const dispose = () => rmSync(directory, { recursive: true, force: true });
    try {
      writeFileSync(file, source, { flag: 'wx', mode: 0o600, flush: true });
    } catch (error) {
      dispose();
      throw error;
    }
    let submitted = false;
    const submit = () => {
      check(!submitted, 'OUTLOOK_PILOT_ACCESS_NATIVE_ALREADY_SUBMITTED');
      verifyIdentity(target);
      const stat = lstatSync(file);
      check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 && (stat.mode & 0o077) === 0
        && digest(readFileSync(file)) === sourceDigest, 'OUTLOOK_PILOT_ACCESS_PREPARED_BYTES_CHANGED');
      submitted = true;
      try {
        const result = sf(['apex', 'run', '--file', file, '--api-version', '67.0']);
        check(result.compiled === true && result.success === true, 'OUTLOOK_PILOT_ACCESS_NATIVE_OUTCOME_UNKNOWN');
        return 'committed';
      } catch (failure) {
        if (failure.status === 1 && typeof failure.stdout === 'string' && failure.stdout.length < 8000000) {
          let result;
          try { result = JSON.parse(failure.stdout); } catch { /* The outcome remains unknown. */ }
          if (result?.status === 1 && result.name === 'executeCompileFailure'
            && result.data?.compiled === false && result.data.success === false) return {outcome:'rolled-back', diagnostic:'compile'};
          if (result?.status === 1 && result.name === 'executeRuntimeFailure'
            && result.data?.compiled === true && result.data.success === false) {
            const detail = String(result.data.exceptionMessage ?? '');
            const diagnostic = /MIXED_DML_OPERATION/.test(detail) ? 'mixed-dml'
              : /LICENSE|licen[cs]e/.test(detail) ? 'missing-license'
                : /Assertion Failed|AssertException/.test(detail) ? 'assertion' : 'runtime';
            return {outcome:'rolled-back', diagnostic};
          }
        }
        if (failure.code === 'ETIMEDOUT' || failure.code === 'ENOSPC') throw failure;
        check(false, 'OUTLOOK_PILOT_ACCESS_NATIVE_OUTCOME_UNKNOWN');
      }
    };
    return { sourceDigest, submit, dispose };
  }

  return {
    verifyIdentity, readInventory, query, enrollmentProvider, preparePilotAccessApex,
    runPilotAccessApex(target, source) {
      const prepared = preparePilotAccessApex(target, source);
      try { return prepared.submit(); }
      finally { prepared.dispose(); }
    },
    activeJobs: () => query("SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 10", true),
    prepare(target, phase) {
      requireEnvironment(target);
      const { packageSha256, paths } = readOutlookPilotPackage(root, phase);
      const directory = mkdtempSync(join(tmpdir(), 'fcos-outlook-devee-zip-'));
      const archive = join(directory, 'package.zip');
      const source = join(root, phase);
      let archiveDigest;
      try {
        execFileSync('zip', ['-X', '-q', archive, ...paths], { cwd: source, stdio: 'pipe' });
        const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n').sort();
        check(same(entries, paths) && entries.includes('package.xml'), 'OUTLOOK_DEVEE_ZIP_LAYOUT_INVALID');
        for (const path of entries) {
          const bytes = execFileSync('unzip', ['-p', archive, path]);
          check(bytes.equals(readFileSync(join(source, path))), 'OUTLOOK_DEVEE_ZIP_BYTES_INVALID');
        }
        archiveDigest = digest(readFileSync(archive));
      } catch (error) {
        rmSync(directory, { force: true, recursive: true });
        throw error;
      }
      return {
        packageSha256,
        submit({ checkOnly, validationId }) {
          verifyIdentity(target);
          check(typeof checkOnly === 'boolean' && (checkOnly ? validationId === null : /^0Af[A-Za-z0-9]{15}$/.test(validationId)),
            'OUTLOOK_DEVEE_PACKAGE_SUBMIT_REFUSED');
          check(readOutlookPilotPackage(root, phase).packageSha256 === packageSha256
            && digest(readFileSync(archive)) === archiveDigest,
            'OUTLOOK_DEVEE_CONVERTED_PACKAGE_CHANGED');
          return sf(outlookDeveePilotDeployArgs(phase, archive, checkOnly));
        },
        cleanup: () => rmSync(directory, { force: true, recursive: true }),
      };
    },
    verifiedReport(target, id, options) {
      requireEnvironment(target);
      check(/^0Af[A-Za-z0-9]{15}$/.test(id), 'OUTLOOK_DEVEE_NATIVE_JOB_INVALID');
      return verifyOutlookPilotNativeReport(sf(['project', 'deploy', 'report', '--job-id', id, '--wait', '12'], 750000), id, options);
    },
  };
}
