import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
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
    && (phase === 'restore' || ['filesSyntheticEmailBodyPdfThroughPublicWrapper', 'filesSyntheticNominationThroughPublicWrapper']
      .every(method => methods.some(row => row.name === pilotTests && row.methodName === method))),
  'OUTLOOK_DEVEE_NATIVE_TEST_COVERAGE_CHANGED');
  return { reportDigest: digest({ id, checkOnly, written, removed, methods, createdDate: report.createdDate }) };
}

export function createOutlookPilotNative({ root, cwd, commandEnvironment }) {
  function sf(args, timeout = 60000) {
    const raw = execFileSync('sf', [...args, '--target-org', org.alias, '--json'], {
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

  return {
    verifyIdentity, readInventory, query,
    activeJobs: () => query("SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 10", true),
    prepare(target, phase) {
      requireEnvironment(target);
      const { packageSha256 } = readOutlookPilotPackage(root, phase);
      return {
        packageSha256,
        submit({ checkOnly, validationId }) {
          verifyIdentity(target);
          check(typeof checkOnly === 'boolean' && (checkOnly ? validationId === null : /^0Af[A-Za-z0-9]{15}$/.test(validationId)),
            'OUTLOOK_DEVEE_PACKAGE_SUBMIT_REFUSED');
          check(readOutlookPilotPackage(root, phase).packageSha256 === packageSha256,
            'OUTLOOK_DEVEE_CONVERTED_PACKAGE_CHANGED');
          return sf(['project', 'deploy', 'start', '--metadata-dir', join(root, phase), '--api-version', '67.0',
            '--test-level', 'RunSpecifiedTests', '--tests', existingTests,
            ...(phase === 'install' ? ['--tests', pilotTests] : []),
            ...(checkOnly ? ['--dry-run'] : []), '--async']);
        },
        cleanup: () => {},
      };
    },
    verifiedReport(target, id, options) {
      requireEnvironment(target);
      check(/^0Af[A-Za-z0-9]{15}$/.test(id), 'OUTLOOK_DEVEE_NATIVE_JOB_INVALID');
      return verifyOutlookPilotNativeReport(sf(['project', 'deploy', 'report', '--job-id', id, '--wait', '12'], 750000), id, options);
    },
  };
}
