import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { outlookDeveeFixturePlan } from './outlook-devee-pilot-lifecycle.mjs';

const base = ['classes/FCOSNominationFilingRest.cls', 'classes/FCOSNominationFilingRest.cls-meta.xml', 'package.xml'];
const fileSets = {
  install: [...base, 'classes/FCOSOutlookDeveePilotTest.cls', 'classes/FCOSOutlookDeveePilotTest.cls-meta.xml',
    'objects/FCOS_Outlook_Pilot_Scope__c.object', 'permissionsets/FCOS_Outlook_Pilot_Test_Data.permissionset'].sort(),
  restore: [...base, 'destructiveChangesPost.xml'].sort(),
};
const expected = {
  install: '622aa04909385dbbe631dfd8ad1c7d60c8b00a41a5ea830c2c09e4fbc8936bf0',
  restore: '6263736672f8a2945860b176564e9af8cb03486904b406cf5a995dcf86ee45a9',
};
const bridgeExpected = {
  install: '636c048f51fcce500f84569fe77015d0e439875a07c98f82b0b363f25b0d3814',
  restore: '822eebfd90068b20458193000c57d506f3e175994918469e587dd6243c48a942',
};
export const deleteOnly = Object.freeze([
  'ApexClass:FCOSOutlookDeveePilotTest',
  'CustomObject:FCOS_Outlook_Pilot_Scope__c',
  'PermissionSet:FCOS_Outlook_Pilot_Test_Data',
]);
export const installOnly = Object.freeze([
  ...deleteOnly, 'ApexClass:FCOSNominationFilingRest',
  ...['Actor_Id__c', 'Expires_At__c', 'File_SHA256__c', 'Nomination_Id__c', 'Organization_Id__c', 'Stem_Digest__c']
    .map(name => 'CustomField:FCOS_Outlook_Pilot_Scope__c.' + name),
].sort());

export function readOutlookPilotPackage(root, phase) {
  check(Object.hasOwn(fileSets, phase), 'OUTLOOK_DEVEE_PHASE_REFUSED');
  const abs = join(root, phase);
  check(lstatSync(abs).isDirectory(), 'OUTLOOK_DEVEE_PACKAGE_PATH_MISMATCH');
  const entries = readdirSync(abs, { recursive: true, withFileTypes: true });
  check(entries.every(entry => entry.isFile() || entry.isDirectory()), 'OUTLOOK_DEVEE_PACKAGE_NONREGULAR');
  const paths = entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(abs.length + 1)).sort();
  check(paths.length === fileSets[phase].length && paths.every((path, i) => path === fileSets[phase][i]),
    'OUTLOOK_DEVEE_PACKAGE_PATH_MISMATCH');
  const files = Object.fromEntries(paths.map(path => [path, readFileSync(join(abs, path))]));
  const packageSha256 = digest(paths.map(path => [path, digest(files[path])]));
  check(packageSha256 === expected[phase], 'OUTLOOK_DEVEE_CONVERTED_PACKAGE_CHANGED');
  const body = files[base[0]].toString('utf8').replace(/\r\n/g, '\n').replace(/\n$/, '');
  check(digest(Buffer.from(body)) === bridgeExpected[phase], 'OUTLOOK_DEVEE_BRIDGE_CHANGED');
  return { packageSha256, paths };
}

export function readOutlookPilotPlan(root) {
  const install = readOutlookPilotPackage(root, 'install');
  const restore = readOutlookPilotPackage(root, 'restore');
  return outlookDeveeFixturePlan({
    orgId: fcosSalesforceEnvironment('devee').orgId, installedBridge: bridgeExpected.install,
    previousBridge: bridgeExpected.restore, installedDigest: install.packageSha256,
    cleanupDigest: restore.packageSha256, removal: deleteOnly,
  });
}
