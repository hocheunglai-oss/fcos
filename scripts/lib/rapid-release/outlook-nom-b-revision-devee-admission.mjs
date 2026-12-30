import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';

const names = Object.freeze([
  'FCOSNomBFileVersion', 'FCOSNominationFilingRest', 'FCOSNominationFilingRestTest', 'FileUploadBinderController',
]);
const existing = names.slice(1);
const tests = ['FCOSNominationFilingRestTest', 'FileUploadBinderControllerTest'];
const wrapperClasses = ['FCOSDeveeNomBRollback', 'FCOSDeveeNomBRollbackTest'];
const permissionSet = 'FCOS_Devee_NomB_Rollback';
const installedClasses = [...wrapperClasses, ...names];
const removedClasses = [...wrapperClasses, 'FCOSNomBFileVersion'];
const same = (a, b) => digest(a) === digest(b);

export const nomBRevisionDeveeAdmission = Object.freeze({
  applicationSha: 'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f',
  salesforceSha: 'd61fb2ee98e0414a5c692bc2480c216fdc01dbe2',
  handoverReceipt: 8934351006,
  closureReceipt: 8936937672,
  closureHash: '4029e93ea6d3d5dfb6a47ee89a4d553492fc6efd9951e82350dd2ecf48a2c48b',
  installValidation: '0AfHF000007TNEv0AO',
  wrapperValidation: '0AfHF000007TS050AG',
  wrapperInstallArchive: '497ef6c6594d33cd6d98b52aa7e770b52ca8867d904e3f7ed616eb61f5dcca2c',
  permissionSet,
  preimagesValidation: '0AfHF000007TNYH0A4',
  restoreArchive: 'd62c280970ad5441d9c463c2a9bd060e5d3c3fb6c700f2c43320d268da1ba6d5',
  preimages: Object.freeze({
    [permissionSet]: false,
    FCOSDeveeNomBRollback: null,
    FCOSDeveeNomBRollbackTest: null,
    FCOSNomBFileVersion: null,
    FCOSNominationFilingRest: '092d898eee140c75818052cd36adc913a923544e24ba4f9b8f54494843dc3c32',
    FCOSNominationFilingRestTest: '3ca11a544dc3203ff409f4dd624208cbb0e6a30677a094da76d30ea592323196',
    FileUploadBinderController: 'c108d8aa577dfa3fb97aa0c3dfc73245498a9a890e606208f2746f53e2be0d4c',
  }),
  postimages: Object.freeze({
    [permissionSet]: true,
    FCOSDeveeNomBRollback: 'dcd51b1a2312ecb70fcc4867ab6b4c8356e82554cfb331eb6493f885a5eab760',
    FCOSDeveeNomBRollbackTest: 'b285c9820353eba1ce88ac496ff98ead5e126435d974f1ab27603170423a3c3d',
    FCOSNomBFileVersion: 'da3f010727f46ca0719e9f7bb38bd3a9cf06ef58713c78640f540ff169145cd2',
    FCOSNominationFilingRest: '0ec16a08d558a7d1a964c8094c2e7d2e0a881ef3d0bacf819fff8ac1f6aa41d0',
    FCOSNominationFilingRestTest: 'd5e6a99f6a6cf2a050248e77773bd69e7da026fe34146c3b2332a0a5b167e967',
    FileUploadBinderController: 'adf80ce9b5865778e4c2dbfd06f1497effaaadd35f640c02f0e0a73e0435c739',
  }),
});

const scope = nomBRevisionDeveeAdmission;

function assertValidation(report, { id, restored, deleted = [], permission, expectedTests = tests, count, now, after, checkOnly = true }) {
  check(report?.id === id && /^0Af[A-Za-z0-9]{15}$/u.test(id ?? '') && report.done === true && report.success === true
    && report.status === 'Succeeded' && report.checkOnly === checkOnly && report.rollbackOnError === true
    && Number(report.numberTestErrors) === 0 && Number(report.numberComponentErrors) === 0
    && Number(report.numberTestsCompleted) === count,
  'NOM_B_REVISION_DEVEE_VALIDATION_REFUSED');
  const created = Date.parse(report.createdDate);
  const completed = Date.parse(report.completedDate);
  check(Number.isFinite(created) && Number.isFinite(completed) && created >= after && completed >= created && now >= completed
    && now - completed < 10 * 24 * 60 * 60_000, 'NOM_B_REVISION_DEVEE_VALIDATION_STALE');
  const entries = report.details?.componentSuccesses;
  check(Array.isArray(entries) && entries.every(row => ['ApexClass', 'PermissionSet'].includes(row.componentType)
    || (row.fileName === 'package.xml' && !row.componentType))
    && (report.details?.componentFailures?.length ?? 0) === 0, 'NOM_B_REVISION_DEVEE_COMPONENT_SCOPE_CHANGED');
  const classes = entries.filter(row => row.componentType === 'ApexClass');
  check(same(classes.filter(row => !row.deleted).map(row => row.fullName).sort(), restored)
    && same(classes.filter(row => row.deleted).map(row => row.fullName).sort(), deleted),
  'NOM_B_REVISION_DEVEE_COMPONENT_SCOPE_CHANGED');
  const permissions = entries.filter(row => row.componentType === 'PermissionSet');
  check(permission ? permissions.length === 1 && permissions[0].fullName === permissionSet
    && Boolean(permissions[0].deleted) === (permission === 'remove') : permissions.length === 0,
  'NOM_B_REVISION_DEVEE_COMPONENT_SCOPE_CHANGED');
  const successes = report.details?.runTestResult?.successes;
  check(Array.isArray(successes) && successes.length === count
    && same([...new Set(successes.map(row => row.name))].sort(), expectedTests), 'NOM_B_REVISION_DEVEE_TEST_SCOPE_CHANGED');
  return { id, completedAt: report.completedDate, testCount: count };
}

export function verifyNomBRevisionDeveeInstall({ target, applicationSha, salesforceSha, handoverReceipt,
  closure, installed, install, combinedInstall, installArchive, baselineRestore, now = Date.now() }) {
  const org = fcosSalesforceEnvironment('devee');
  check(target?.orgId === org.orgId && target.isSandbox === true && target.username === org.username
    && applicationSha === scope.applicationSha && salesforceSha === scope.salesforceSha
    && handoverReceipt === scope.handoverReceipt, 'NOM_B_REVISION_DEVEE_SCOPE_CHANGED');
  const {recordHash, ...payload} = closure?.payload ?? {};
  check(closure?.id === scope.closureReceipt && closure.creator?.id === 41898282
    && closure.environment === 'fcos-release-journal-v1' && recordHash === scope.closureHash
    && digest(payload) === recordHash && payload.event === 'outlook_nom_b_production_fixture.result'
    && payload.data?.outcome === 'terminal_adopted_without_filing', 'NOM_B_REVISION_DEVEE_ORIGINAL_CLOSURE_CHANGED');
  check(same(installed, scope.preimages), 'NOM_B_REVISION_DEVEE_PREIMAGE_CHANGED');
  const installedProof = assertValidation(install, {
    id: scope.installValidation, restored: names, count: 31, now, after: Date.parse('2026-12-29T16:15:00Z'),
  });
  const restoreProof = assertValidation(baselineRestore, {
    id: scope.preimagesValidation, restored: existing, count: 29, now, after: Date.parse('2026-12-29T17:10:00Z'),
  });
  check(Buffer.isBuffer(installArchive) && digest(installArchive) === scope.wrapperInstallArchive,
    'NOM_B_REVISION_DEVEE_INSTALL_ARCHIVE_CHANGED');
  const wrapperProof = assertValidation(combinedInstall, {
    id: scope.wrapperValidation, restored: installedClasses, permission: 'install', expectedTests: ['FCOSDeveeNomBRollbackTest', ...tests],
    count: 35, now, after: Date.parse(installedProof.completedAt),
  });
  return { installValidation: installedProof, wrapperValidation: wrapperProof, restoreClassValidation: restoreProof, fullRestoreStillRequired: true };
}

export function verifyNomBRevisionRetryInstallReport({ report, id, startedAt, now = Date.now() }) {
  return assertValidation(report, {
    id, restored: installedClasses, permission: 'install', expectedTests: ['FCOSDeveeNomBRollbackTest', ...tests],
    count: 35, now, after: Date.parse(startedAt) - 30_000, checkOnly: false,
  });
}

export function verifyNomBRevisionDeveeFullRestore({ report, archive, installed, installedAt, now = Date.now() }) {
  check(same(installed, scope.postimages), 'NOM_B_REVISION_DEVEE_POSTIMAGE_CHANGED');
  check(Buffer.isBuffer(archive) && digest(archive) === scope.restoreArchive, 'NOM_B_REVISION_DEVEE_RESTORE_ARCHIVE_CHANGED');
  check(report?.id !== scope.preimagesValidation, 'NOM_B_REVISION_DEVEE_FULL_RESTORE_REQUIRED');
  return assertValidation(report, {
    id: report?.id, restored: existing, deleted: removedClasses, permission: 'remove', count: 29, now, after: Date.parse(installedAt),
  });
}
