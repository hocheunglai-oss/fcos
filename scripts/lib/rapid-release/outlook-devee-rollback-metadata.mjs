import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { pair, pairHash } from './outlook-devee-pair.mjs';
import { deveeRollbackMetadata } from './outlook-devee-wire.mjs';
export { deveeRollbackMetadata } from './outlook-devee-wire.mjs';

const org = fcosSalesforceEnvironment('devee');
const endpoint = 'FCOSDeveeNomBRollback';
const endpointTest = 'FCOSDeveeNomBRollbackTest';
const access = 'FCOS_Devee_NomB_Rollback';
const permanentTest = 'FCOSNominationFilingRestTest';
const expectedMembers = ['ApexClass:' + endpoint, 'ApexClass:' + endpointTest, 'PermissionSet:' + access];
const jobId = /^0Af[A-Za-z0-9]{15}$/u;

const classHashes = {
  [endpoint]: 'ac7cc0e1db6dba6718575eda8a5a965e2ecedc5ce64477af7265a45bc0f3d3d3',
  [endpointTest]: 'a1c7f90ca0d1ad62710fc3ba6c139d12d675d580efffcbe89351cc779c7592f8',
};
const bridgeDigest = '72a47e3436da6af30ccfef453748ffeab0a3678c1698311d690a03249fde9909';
const guardDigest = 'e2aec16077255d47491e7d99c3508b5c9a6292e1103a1fa4a3b92bc44492b60b';
const hashSource = source => digest(Buffer.from(source.replace(/\r\n/g, '\n')));
export function matchesDeveeRollbackClassBody(source, expected) {
  if (typeof source !== 'string') return false;
  return hashSource(source) === expected
    || (!source.endsWith('\n') && hashSource(source + '\n') === expected);
}

export const originalDeveeRollbackInstall = Object.freeze({
  controllerSha: '75581655a56ceb7bcd6ce0d27c94bb8629808ced',
  handoverReceiptId: 8777302029,
  intentId: 8777360322,
  intentHash: '56567cca1191d973ab8e5dd2e7fb696ec7c4f766927b7c11d904eeb6dd0d86f9',
  submissionId: 8777363814,
  submissionHash: '683efa03c207031ff4d10bf52b4d3beb54a67b7970049037c68e014ea181719f',
  jobId: '0AfHF000007Rgn70AC',
});

export function isOriginalDeveeRollbackInstallChain(chain) {
  if (chain.length !== 2) return false;
  const [intent, submission] = chain;
  const original = originalDeveeRollbackInstall;
  return intent.id === original.intentId && intent.payload.recordHash === original.intentHash
    && submission.id === original.submissionId && submission.payload.recordHash === original.submissionHash;
}

export const originalDeveeQuickRemoval = Object.freeze({
  controllerSha: '422e96517a877a480544d105f11f3bd01b69f66b',
  ownerReceiptId: 8780501353,
  validationIntentId: 8779472500,
  validationResultId: 8779522294,
  validationId: '0AfHF000007RhrF0AS',
  validationDigest: '256dbc54a27f28665e291f792e66ed9401944bcf44977fe9af6042ad6c500b89',
  intentId: 8780706371,
  submissionId: 8780710598,
  submissionHash: '5a2b4a0e2d6aeb41cad1d2268d2fbd489520bdf64d945b105b1d55e93c2eb119',
  jobId: '0AfHF000007Ri2Y0AS',
});

export function isOriginalDeveeQuickRemovalChain(chain) {
  const original = originalDeveeQuickRemoval;
  return chain.length === 21 && chain[19]?.id === original.intentId
    && chain[20]?.id === original.submissionId && chain[20].payload.recordHash === original.submissionHash;
}

export function originalInstallOwnerReceipt(intentRecord, submissionRecord) {
  const original = originalDeveeRollbackInstall;
  check(intentRecord?.id === original.intentId && submissionRecord?.id === original.submissionId
    && submissionRecord.payload.data.jobId === original.jobId
    && intentRecord.payload.data.ownerReceiptId === original.handoverReceiptId
    && intentRecord.payload.data.validationId === null, 'DEVEE_ROLLBACK_ORIGINAL_INSTALL_ADOPTION_REFUSED');
  return original.handoverReceiptId;
}

const toArray = value => value == null ? [] : Array.isArray(value) ? value : [value];
const sameMembers = members => [...members].sort().join(',') === [...expectedMembers].sort().join(',');

export function readDeveeRollbackArchives({ installPath, removePath }, planHash) {
  const selected = planHash === pairHash ? pair.metadata : deveeRollbackMetadata;
  const install = readFileSync(installPath), remove = readFileSync(removePath);
  check(digest(install) === selected.installSha256
    && digest(remove) === selected.removeSha256, 'DEVEE_ROLLBACK_ARCHIVE_MISMATCH');
  return { install, remove };
}

function verifyDeveeRollbackMetadataPostimage(report, { id, kind, submittedAt }) {
  const checkOnly = kind.endsWith('-validation');
  const install = kind.startsWith('install');
  check(jobId.test(id) && report?.id === id && report.checkOnly === checkOnly
    && report.status === 'Succeeded' && report.done === true && report.success === true
    && report.rollbackOnError === true && Number(report.numberComponentErrors) === 0
    && Number(report.numberTestErrors) === 0
    && Date.parse(report.createdDate) >= Date.parse(submittedAt) - 30000,
  'DEVEE_ROLLBACK_REPORT_INVALID');
  const changed = toArray(report.details?.componentSuccesses).filter(row =>
    !((!row.componentType) && ['package.xml', 'destructiveChangesPre.xml', 'destructiveChangesPost.xml'].includes(row.fullName)));
  check(sameMembers(changed.map(row => row.componentType + ':' + row.fullName))
    && changed.every(row => row.success === true && (row.deleted === true) === !install),
  'DEVEE_ROLLBACK_METADATA_SCOPE_MISMATCH');
  return digest({ id, kind, createdAt: report.createdDate, members: expectedMembers });
}

export function verifyDeveeRollbackMetadataReport(report, scope) {
  const reportDigest = verifyDeveeRollbackMetadataPostimage(report, scope);
  const install = scope.kind.startsWith('install');
  const methods = toArray(report.details?.runTestResult?.successes);
  check(install ? methods.some(row => row.name === endpointTest && row.methodName === 'exactPairRejectsUnrelatedAndRollsBack')
    : methods.some(row => row.name === permanentTest), 'DEVEE_ROLLBACK_TEST_MISSING');
  return reportDigest;
}

export function verifyDeveeQuickRemoval(report, validation, {
  submittedAt, validationSubmittedAt, validationId, expectedValidationDigest, removalId,
}) {
  const validationDigest = verifyDeveeRollbackMetadataReport(validation, {
    id: validationId, kind: 'remove-validation', submittedAt: validationSubmittedAt,
  });
  const removeDigest = verifyDeveeRollbackMetadataPostimage(report, { id: removalId, kind: 'remove', submittedAt });
  const methods = toArray(validation.details?.runTestResult?.successes);
  check(removalId !== validationId && Date.parse(validation.createdDate) <= Date.parse(report.createdDate)
    && validationDigest === expectedValidationDigest && validation.runTestsEnabled === true
    && methods.length > 0 && validation.numberTestsTotal === methods.length && validation.numberTestsCompleted === methods.length && methods.every(row => row.name === permanentTest && typeof row.methodName === 'string')
    && new Set(methods.map(row => row.methodName)).size === methods.length
    && report.runTestsEnabled === false && report.numberTestsTotal === 0 && report.numberTestsCompleted === 0
    && toArray(report.details?.runTestResult?.successes).length === 0
    && report.numberComponentsTotal === 3 && report.numberComponentsDeployed === 3,
  'DEVEE_ROLLBACK_QUICK_REMOVAL_UNVERIFIED');
  return digest({ removeDigest, validationDigest, validationId: validationId, jobId: removalId,
    validationMethods: methods.map(row => row.methodName).sort(), deployedComponents: report.numberComponentsDeployed });
}

export function verifyOriginalDeveeQuickRemoval(report, validation, timing) {
  const original = originalDeveeQuickRemoval;
  check(validation.numberTestsTotal === 14, 'DEVEE_ROLLBACK_QUICK_REMOVAL_UNVERIFIED');
  return verifyDeveeQuickRemoval(report, validation, {
    ...timing, validationId: original.validationId, expectedValidationDigest: original.validationDigest, removalId: original.jobId,
  });
}

export async function assertDeveeDependencyQueries({ queries, submitBatch }) {
  const exact = /^SELECT Id FROM ([A-Za-z0-9_]+) WHERE ([A-Za-z0-9_]+) IN \('[A-Za-z0-9]{18}'(?:,'[A-Za-z0-9]{18}')*\)(?: AND Id NOT IN \('[A-Za-z0-9]{18}'(?:,'[A-Za-z0-9]{18}')*\))? LIMIT 1$/u;
  const unique = [...new Set(queries)];
  check(unique.every(query => exact.test(query)), 'DEVEE_ROLLBACK_DEPENDENCY_QUERY_INVALID');
  for (let i = 0; i < unique.length; i += 25) {
    const chunk = unique.slice(i, i + 25);
    const data = await submitBatch({ haltOnError: false, batchRequests: chunk.map(q => ({
      method: 'GET', url: 'v67.0/query?q=' + encodeURIComponent(q),
    })) });
    check(Array.isArray(data.results) && data.results.length === chunk.length, 'DEVEE_ROLLBACK_DEPENDENCY_INCOMPLETE');
    for (const [index, item] of data.results.entries()) {
      const [_, object, field] = exact.exec(chunk[index]);
      const source = (object + '_' + field).toUpperCase();
      const nativeCode = item.result?.[0]?.errorCode;
      const detail = /^[A-Z0-9_]+$/u.test(nativeCode ?? '') ? '_' + nativeCode : '';
      check(item.statusCode === 200 && item.result?.done === true && Array.isArray(item.result.records),
        'DEVEE_ROLLBACK_DEPENDENCY_REFUSED_' + source + detail);
      check(item.result.totalSize === 0 && item.result.records.length === 0, 'DEVEE_ROLLBACK_FOREIGN_FIXTURE_DEPENDENCY');
    }
    check(data.hasErrors === false, 'DEVEE_ROLLBACK_DEPENDENCY_INCOMPLETE');
  }
}

export function createDeveeRollbackMetadataClient({ command = 'sf', env, cwd, planHash }) {
  const scoped = planHash === pairHash;
  const selected = scoped ? pair.metadata : deveeRollbackMetadata;
  function sf(args, timeout = 60000) {
    let raw;
    try {
      raw = execFileSync(command, [...args, '--target-org', org.alias, '--json'], {
        cwd, env, timeout, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      raw = error.stdout;
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed.result && (parsed.status === 0 || args[2] === 'report')) return parsed.result;
    } catch { /* Provider output may contain credentials. */ }
    throw Error('DEVEE_ROLLBACK_CLI_REFUSED');
  }

  function query(soql, tooling = false) {
    const result = sf(['data', 'query', '--query', soql, '--api-version', '67.0', ...(tooling ? ['--use-tooling-api'] : [])]);
    check(result.done === true && result.records.length === result.totalSize, 'DEVEE_ROLLBACK_INCOMPLETE_QUERY');
    return result.records;
  }

  function verifyIdentity() {
    const display = sf(['org', 'display']);
    check(display.id === org.orgId && display.username === org.username && display.instanceUrl === org.instanceUrl,
      'DEVEE_ROLLBACK_WRONG_ORG');
    const [organization, extra] = query('SELECT Id, IsSandbox FROM Organization LIMIT 2');
    check(!extra && organization?.Id === org.orgId && organization.IsSandbox === true, 'DEVEE_ROLLBACK_WRONG_ORG');
  }

  async function dependencyBatch(queries) {
    verifyIdentity();
    return assertDeveeDependencyQueries({ queries, submitBatch(batch) {
      let raw;
      try {
        raw = execFileSync(command, ['api', 'request', 'rest', '/services/data/v67.0/composite/batch',
          '--method', 'POST', '--header', 'Content-Type:application/json', '--body', '-', '--target-org', org.alias], {
          cwd, env, input: JSON.stringify(batch), encoding: 'utf8', timeout: 45000,
          maxBuffer: 2 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
        });
        return JSON.parse(raw);
      } catch {
        throw Error('DEVEE_ROLLBACK_DEPENDENCY_BATCH_REFUSED');
      }
    } });
  }

  function assertInstalled(installed) {
    verifyIdentity();
    if (scoped) {
      const tests = query("SELECT Body,Status,ApiVersion FROM ApexClass WHERE Name='FCOSNominationFilingRestTest'", true);
      check(tests.length === 1 && tests[0].Status === 'Active' && tests[0].ApiVersion === 67
        && matchesDeveeRollbackClassBody(tests[0].Body, pair.bridgeTest), 'DEVEE_PAIR_PERMANENT_TEST_DRIFT');
    }
    const rows = query(`SELECT Id,Name,Body,Status,ApiVersion FROM ApexClass WHERE Name IN ('${endpoint}','${endpointTest}','FCOSNominationFilingRest')`, true);
    const bridge = rows.find(row => row.Name === 'FCOSNominationFilingRest');
    const [guard, otherGuard] = query("SELECT Body,Status FROM ApexTrigger WHERE Name='FCOSNominationReceiptGuard'", true);
    check(bridge?.Status === 'Active' && bridge.ApiVersion === 67 && (scoped ? matchesDeveeRollbackClassBody(bridge.Body, pair.bridgeBody) : hashSource(bridge.Body) === bridgeDigest)
      && !otherGuard && guard?.Status === 'Active' && hashSource(guard.Body.replace(/\n$/, '')) === guardDigest,
    'DEVEE_ROLLBACK_PERMANENT_METADATA_DRIFT');
    const own = rows.filter(row => row.Name !== bridge.Name);
    const sets = query(`SELECT Id FROM PermissionSet WHERE Name='${access}'`);
    if (!installed) {
      check(own.length === 0 && sets.length === 0, 'DEVEE_ROLLBACK_COMPONENTS_PRESENT');
      return;
    }
    check(own.length === 2 && own.every(row => matchesDeveeRollbackClassBody(row.Body, (scoped ? selected.classHashes : classHashes)[row.Name])
      && row.Status === 'Active' && row.ApiVersion === 67) && sets.length === 1, 'DEVEE_ROLLBACK_INSTALLED_BODY_MISMATCH');
    const permissions = query(`SELECT SetupEntityId FROM SetupEntityAccess WHERE ParentId='${sets[0].Id}'`);
    check(permissions.length === 1 && permissions[0].SetupEntityId === own.find(row => row.Name === endpoint)?.Id
      && query(`SELECT Id FROM ObjectPermissions WHERE ParentId='${sets[0].Id}' LIMIT 1`).length === 0,
    'DEVEE_ROLLBACK_ACCESS_MISMATCH');
  }

  function assertNoDeployments() {
    const rows = query("SELECT Id FROM DeployRequest WHERE Status IN ('Pending','InProgress','Canceling','FinalizingDeploy') LIMIT 1", true);
    check(rows.length === 0, 'DEVEE_ROLLBACK_CONCURRENT_DEPLOYMENT');
  }

  return {
    verifyIdentity, assertInstalled, assertNoDeployments, query, dependencyBatch,
    describe(sobject) {
      check(/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(sobject), 'DEVEE_ROLLBACK_INVALID_OBJECT');
      return sf(['sobject', 'describe', '--sobject', sobject, '--api-version', '67.0']);
    },
    report(id) {
      verifyIdentity();
      check(jobId.test(id), 'DEVEE_ROLLBACK_JOB_INVALID');
      return sf(['project', 'deploy', 'report', '--job-id', id]);
    },
    submit({ kind, archive, validationId }) {
      verifyIdentity();
      assertNoDeployments();
      check(['install', 'remove-validation', 'remove'].includes(kind), 'DEVEE_ROLLBACK_METADATA_PHASE_INVALID');
      if (validationId) {
        check(jobId.test(validationId) && ['install', 'remove'].includes(kind), 'DEVEE_ROLLBACK_QUICK_DEPLOY_INVALID');
        return sf(['project', 'deploy', 'quick', '--job-id', validationId, '--async']).id;
      }
      const install = kind === 'install';
      check(Buffer.isBuffer(archive) && digest(archive) === (install
        ? selected.installSha256 : selected.removeSha256), 'DEVEE_ROLLBACK_ARCHIVE_MISMATCH');
      const directory = mkdtempSync(join(tmpdir(), 'fcos-devee-rollback-'));
      const zip = join(directory, 'exact.zip');
      try {
        writeFileSync(zip, archive, { flag: 'wx', mode: 0o600 });
        return sf(['project', 'deploy', 'start', '--metadata-dir', zip, '--single-package', '--api-version', '67.0',
          '--test-level', 'RunSpecifiedTests', '--tests', install ? endpointTest : permanentTest,
          ...(kind === 'remove-validation' ? ['--dry-run'] : []), '--async']).id;
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}

const event = 'outlook_devee_rollback_metadata';
const kinds = ['install', 'remove-validation', 'remove'];

export function isTerminalRemovalValidationFailure(report, { id, submittedAt }) {
  return jobId.test(id ?? '') && report?.id === id && report.done === true
    && report.status === 'Failed' && report.success === false && report.checkOnly === true
    && report.rollbackOnError === true && Number.isFinite(Date.parse(submittedAt))
    && Date.parse(report.createdDate) >= Date.parse(submittedAt) - 30000;
}

export async function advanceDeveeRollbackMetadata({
  kind, planHash, archives, journal, provider, assertOwner, assertCleanup, eligibleInstallValidation, beforeNewSubmission, now = Date.now,
}) {
  check(kinds.includes(kind) && typeof planHash === 'string' && /^[a-f0-9]{64}$/u.test(planHash)
    && typeof assertOwner === 'function', 'DEVEE_ROLLBACK_METADATA_OWNER_REQUIRED');
  const archive = kind === 'install' ? archives.install : archives.remove;
  const selected = planHash === pairHash ? pair.metadata : deveeRollbackMetadata;
  const archiveSha256 = kind === 'install' ? selected.installSha256 : selected.removeSha256;
  check(Buffer.isBuffer(archive) && digest(archive) === archiveSha256, 'DEVEE_ROLLBACK_ARCHIVE_MISMATCH');

  const owner = await assertOwner({ kind, planHash });
  check(Number.isSafeInteger(owner?.receiptId) && owner.receiptId > 0 && owner.orgId === org.orgId
    && owner.planHash === planHash && owner.mode === (kind === 'install' ? 'install' : 'cleanup'),
  'DEVEE_ROLLBACK_METADATA_OWNER_REQUIRED');
  const rows = await journal.read();
  const operationId = planHash + ':' + kind;
  const events = rows.filter(row => row.payload.data.operationId === operationId);
  const intentRecord = events.find(row => row.payload.event === event + '.intent');
  const submissionRecord = events.find(row => row.payload.event === event + '.submitted');
  const existingIntent = intentRecord?.payload.data;
  const quickRecovery = kind === 'remove' && owner.adoptOriginalRemoval === true;
  const original = originalDeveeQuickRemoval;
  if (quickRecovery) {
    check(intentRecord?.id === original.intentId && submissionRecord?.id === original.submissionId
      && submissionRecord.payload.recordHash === original.submissionHash
      && existingIntent.validationId === original.validationId && submissionRecord.payload.data.jobId === original.jobId,
    'DEVEE_ROLLBACK_ORIGINAL_REMOVE_ADOPTION_REFUSED');
  }
  const ownerReceiptId = quickRecovery ? original.ownerReceiptId
    : kind === 'install' && owner.adoptOriginalInstall === true
      ? originalInstallOwnerReceipt(intentRecord, submissionRecord) : owner.receiptId;
  const binding = { operationId, planHash, kind, archiveSha256, ownerReceiptId };
  if (existingIntent) {
    check(Object.entries(binding).every(([key, value]) => existingIntent[key] === value),
      'DEVEE_ROLLBACK_ORIGINAL_INTENT_MISMATCH');
  } else {
    check(events.length === 0, 'DEVEE_ROLLBACK_JOURNAL_SEQUENCE_INVALID');
  }

  const validation = rows.find(row => row.payload.event === event + '.result'
    && row.payload.data.operationId === planHash + ':remove-validation')?.payload.data;
  if (kind === 'remove') {
    check(typeof assertCleanup === 'function', 'DEVEE_ROLLBACK_ACCESS_CLEANUP_REQUIRED');
    await assertCleanup();
    check(validation?.outcome === 'verified' && validation.archiveSha256 === archiveSha256
      && jobId.test(validation.jobId ?? ''), 'DEVEE_ROLLBACK_REMOVAL_VALIDATION_REQUIRED');
  }
  const previousHash = chain => chain.at(-1)?.payload.recordHash ?? null;
  const verified = events.find(row => row.payload.event === event + '.result')?.payload.data;
  if (verified) {
    const originalSubmission = submissionRecord?.payload.data;
    check(existingIntent && originalSubmission && verified.jobId === originalSubmission.jobId
      && Object.entries(binding).every(([key, value]) => originalSubmission[key] === value && verified[key] === value),
    'DEVEE_ROLLBACK_JOURNAL_SEQUENCE_INVALID');
    if (verified.outcome === 'terminal_validation_failure') {
      check(kind === 'remove-validation' && jobId.test(verified.jobId ?? '')
        && verified.archiveSha256 === archiveSha256, 'DEVEE_ROLLBACK_JOURNAL_SEQUENCE_INVALID');
      await provider.assertInstalled(true);
      return { state: 'cleanup_recovery_required', jobId: verified.jobId, outcome: verified.outcome };
    }
    check(verified.outcome === 'verified', 'DEVEE_ROLLBACK_JOURNAL_SEQUENCE_INVALID');
    if (kind !== 'remove-validation') await provider.assertInstalled(kind === 'install');
    return { state: 'verified', jobId: verified.jobId };
  }
  const submitted = submissionRecord?.payload.data;
  if (submitted) {
    check(existingIntent && jobId.test(submitted.jobId ?? '') && submitted.jobId !== existingIntent.validationId,
      'DEVEE_ROLLBACK_JOURNAL_SEQUENCE_INVALID');
    check(Object.entries(binding).every(([key, value]) => submitted[key] === value),
      'DEVEE_ROLLBACK_JOURNAL_SEQUENCE_INVALID');
    const report = await provider.report(submitted.jobId);
    check(report?.id === submitted.jobId && typeof report.done === 'boolean', 'DEVEE_ROLLBACK_REPORT_INVALID');
    if (!report.done) return { state: 'pending', jobId: submitted.jobId };
    // A failed check-only job is terminal evidence, not a successful removal
    // validation and not authority to submit a replacement deployment.
    if (kind === 'remove-validation' && isTerminalRemovalValidationFailure(report, {
      id: submitted.jobId, submittedAt: existingIntent.submittedAt,
    })) {
      await provider.assertInstalled(true);
      const outcome = 'terminal_validation_failure';
      const reportDigest = digest({ id: report.id, status: report.status, done: report.done,
        success: report.success, checkOnly: report.checkOnly, rollbackOnError: report.rollbackOnError,
        createdDate: report.createdDate });
      await journal.append(event + '.result', { ...binding, jobId: submitted.jobId, reportDigest, outcome },
        { expectedPreviousHash: previousHash(rows), idempotent: true });
      return { state: 'cleanup_recovery_required', jobId: submitted.jobId, outcome };
    }
    let reportDigest;
    if (quickRecovery) {
      const priorIntent = rows.find(row => row.id === original.validationIntentId);
      const priorResult = rows.find(row => row.id === original.validationResultId);
      check(isOriginalDeveeQuickRemovalChain(rows) && priorIntent?.payload.event === event + '.intent'
        && priorIntent.payload.data.operationId === planHash + ':remove-validation'
        && priorResult?.payload.event === event + '.result' && priorResult.payload.data === validation
        && validation.jobId === original.validationId && validation.reportDigest === original.validationDigest,
      'DEVEE_ROLLBACK_ORIGINAL_REMOVE_ADOPTION_REFUSED');
      reportDigest = verifyOriginalDeveeQuickRemoval(report, await provider.report(validation.jobId), {
        submittedAt: existingIntent.submittedAt, validationSubmittedAt: priorIntent.payload.data.submittedAt,
      });
    } else if (kind === 'remove') {
      const validationIntent = rows.find(row => row.payload.event === event + '.intent'
        && row.payload.data.operationId === planHash + ':remove-validation')?.payload.data;
      check(validationIntent?.ownerReceiptId === ownerReceiptId && validation.ownerReceiptId === ownerReceiptId
        && validationIntent.archiveSha256 === archiveSha256 && existingIntent.validationId === validation.jobId,
      'DEVEE_ROLLBACK_REMOVAL_VALIDATION_REQUIRED');
      reportDigest = verifyDeveeQuickRemoval(report, await provider.report(validation.jobId), {
        submittedAt: existingIntent.submittedAt, validationSubmittedAt: validationIntent.submittedAt,
        validationId: validation.jobId, expectedValidationDigest: validation.reportDigest, removalId: submitted.jobId,
      });
    } else {
      reportDigest = verifyDeveeRollbackMetadataReport(report, { id: submitted.jobId, kind, submittedAt: existingIntent.submittedAt });
    }
    if (kind !== 'remove-validation') await provider.assertInstalled(kind === 'install');
    await journal.append(event + '.result', { ...binding, jobId: submitted.jobId, reportDigest, outcome: 'verified' },
      { expectedPreviousHash: previousHash(rows), idempotent: true });
    return { state: 'verified', jobId: submitted.jobId };
  }
  if (existingIntent) return { state: 'reconcile_original', operationId };

  check(!rows.some(row => row.payload.event === event + '.intent'
    && !rows.some(outcome => outcome.payload.event === event + '.result'
      && outcome.payload.data.operationId === row.payload.data.operationId)),
  'DEVEE_ROLLBACK_PRIOR_METADATA_UNRESOLVED');
  await provider.assertInstalled(kind !== 'install');
  await beforeNewSubmission?.();
  const validationId = kind === 'remove' ? validation.jobId : kind === 'install' && eligibleInstallValidation === true
    ? selected.qualifiedInstallJob : null;
  const submittedAt = new Date(now()).toISOString();
  const intent = await journal.append(event + '.intent', { ...binding, validationId, submittedAt },
    { expectedPreviousHash: previousHash(rows), idempotent: true });
  const nativeJob = await provider.submit({ kind, archive, validationId });
  check(jobId.test(nativeJob ?? '') && nativeJob !== validationId, 'DEVEE_ROLLBACK_RECONCILE_ORIGINAL_SUBMISSION');
  await journal.append(event + '.submitted', { ...binding, jobId: nativeJob },
    { expectedPreviousHash: intent.payload.recordHash, idempotent: true });
  return { state: 'pending', jobId: nativeJob };
}
