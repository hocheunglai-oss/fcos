import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';

const jobId = /^0Af[A-Za-z0-9]{15}$/u;
const classes = Object.keys(scope.preimages).filter(name => name !== scope.permissionSet);

export function createNomBRevisionDeveeNative({ command, cwd, env, run = execFileSync }) {
  const org = fcosSalesforceEnvironment('devee');
  function sf(args) {
    let payload;
    try {
      payload = JSON.parse(run(command, [...args, '--target-org', org.alias, '--json'], {
        cwd, env: {...env, SF_DISABLE_LOG_FILE: 'true'}, encoding: 'utf8', timeout: 40_000, stdio: ['ignore','pipe','pipe'],
      }));
    } catch (error) {
      // Deploy reports can use nonzero exit status for a known native terminal failure.
      if (args[2] !== 'report' || typeof error.stdout !== 'string') throw new Error('NOM_B_REVISION_DEVEE_COMMAND_OUTCOME_UNKNOWN');
      try { payload = JSON.parse(error.stdout); }
      catch { throw new Error('NOM_B_REVISION_DEVEE_REPORT_UNREADABLE'); }
    }
    check(payload?.result && (payload.status === 0 || args[2] === 'report'), 'NOM_B_REVISION_DEVEE_COMMAND_REFUSED');
    return payload.result;
  }
  function query(soql, tooling = false) {
    const result = sf(['data','query',...(tooling ? ['--use-tooling-api'] : []),'--query',soql]);
    check(result.done === true && Array.isArray(result.records) && result.totalSize === result.records.length,
      'NOM_B_REVISION_DEVEE_QUERY_INCOMPLETE');
    return result.records;
  }
  function verifyTarget() {
    const identity = sf(['org','display']);
    check(identity?.id === org.orgId && identity?.username === org.username && identity?.instanceUrl === org.instanceUrl,
      'NOM_B_REVISION_DEVEE_ORG_CHANGED');
    const organizations = query('SELECT Id, IsSandbox FROM Organization');
    check(organizations.length === 1 && organizations[0].Id === org.orgId && organizations[0].IsSandbox === true,
      'NOM_B_REVISION_DEVEE_ORG_CHANGED');
    return { orgId: org.orgId, isSandbox:true, username:org.username };
  }
  function deployArchive(archive, { dryRun, tests }) {
    verifyTarget();
    const directory = mkdtempSync(join(tmpdir(),'fcos-nom-b-revision-deploy-'));
    const archivePath = join(directory,'metadata.zip');
    try {
      writeFileSync(archivePath,archive,{mode:0o600,flag:'wx'});
      return sf(['project','deploy','start','--metadata-dir',archivePath,'--single-package','--api-version','64.0',
        ...(dryRun ? ['--dry-run'] : []),'--async','--test-level','RunSpecifiedTests',...tests.flatMap(test=>['--tests',test])]).id;
    } finally {
      rmSync(directory,{recursive:true,force:true});
    }
  }
  const baseTests = ['FCOSNominationFilingRestTest','FileUploadBinderControllerTest'];
  return {
    verifyTarget,
    readReport(id) {
      check(jobId.test(id), 'NOM_B_REVISION_DEVEE_REPORT_ID_INVALID');
      verifyTarget();
      const report = sf(['project','deploy','report','--job-id',id]);
      check(report.id === id, 'NOM_B_REVISION_DEVEE_REPORT_ID_CHANGED');
      return report;
    },
    readClassDigests() {
      verifyTarget();
      const names = classes.map(name => "'" + name + "'").join(',');
      const rows = query('SELECT Id, Name, Body FROM ApexClass WHERE NamespacePrefix = null AND Name IN (' + names + ')',true);
      check(rows.every(row => classes.includes(row.Name) && typeof row.Body === 'string')
        && new Set(rows.map(row => row.Name)).size === rows.length,'NOM_B_REVISION_DEVEE_CLASS_READ_CHANGED');
      const permissions = query("SELECT Id FROM PermissionSet WHERE Name = '" + scope.permissionSet + "' AND IsOwnedByProfile = false");
      check(permissions.length <= 1, 'NOM_B_REVISION_DEVEE_PERMISSION_READ_CHANGED');
      if (permissions.length === 1) {
        const [{Id: permissionId}] = permissions;
        const wrapper = rows.find(row => row.Name === 'FCOSDeveeNomBRollback');
        check(/^[A-Za-z0-9]{18}$/u.test(permissionId ?? '') && /^[A-Za-z0-9]{18}$/u.test(wrapper?.Id ?? ''),
          'NOM_B_REVISION_DEVEE_PERMISSION_READ_CHANGED');
        const accesses = query("SELECT SetupEntityId, SetupEntityType FROM SetupEntityAccess WHERE ParentId = '" + permissionId + "'");
        check(accesses.length === 1 && accesses[0].SetupEntityId === wrapper.Id && accesses[0].SetupEntityType === 'ApexClass',
          'NOM_B_REVISION_DEVEE_PERMISSION_SCOPE_CHANGED');
      }
      const observedClasses = Object.fromEntries(classes.map(name => {
        const row = rows.find(item => item.Name === name);
        return [name,row ? digest(row.Body.replace(/\r\n/g,'\n').replace(/\n$/,'')) : null];
      }));
      return { [scope.permissionSet]: permissions.length === 1, ...observedClasses };
    },
    quickDeploy(validationId) {
      check(jobId.test(validationId) && ![scope.installValidation, scope.wrapperValidation, scope.preimagesValidation].includes(validationId),'NOM_B_REVISION_DEVEE_QUICK_VALIDATION_INVALID');
      verifyTarget();
      return sf(['project','deploy','quick','--job-id',validationId,'--async']).id;
    },
    deployRetryInstall(archive) {
      check(Buffer.isBuffer(archive) && digest(archive) === scope.wrapperInstallArchive,'NOM_B_REVISION_DEVEE_INSTALL_ARCHIVE_CHANGED');
      return deployArchive(archive,{dryRun:false,tests:['FCOSDeveeNomBRollbackTest',...baseTests]});
    },
    validateRestore(archive) {
      check(Buffer.isBuffer(archive) && digest(archive) === scope.restoreArchive,'NOM_B_REVISION_DEVEE_RESTORE_ARCHIVE_CHANGED');
      return deployArchive(archive,{dryRun:true,tests:baseTests});
    },
  };
}
