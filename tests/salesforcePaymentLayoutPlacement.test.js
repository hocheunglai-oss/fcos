import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from '../scripts/deploy-salesforce-reviewed-manifest.mjs';
import { salesforcePromotionHash as hash } from '../scripts/lib/salesforce-promotion-journal.mjs';
import { inventoryFromFiles, projectedNativeInventoryHash } from '../scripts/lib/salesforce-reviewed-release.mjs';
import {
  PAYMENT_LAYOUT_ID, PAYMENT_LAYOUT_PATH, PAYMENT_LAYOUT_PROJECTION,
  paymentLayoutPlacementDescriptors, placeStaffPaymentSection, readPaymentLayoutPlacement,
} from '../scripts/lib/salesforce-payment-layout-placement.mjs';

const namespace = 'http://soap.sforce.com/2006/04/metadata';
const layout = (field, later = '') => `<Layout xmlns="${namespace}">
    <layoutSections>
        <layoutColumns>
            <layoutItems>
                <behavior>Edit</behavior>
                <field>${field}</field>
            </layoutItems>
        </layoutColumns>
    </layoutSections>
${later}</Layout>
`;
const source = 'classes/Example.cls';
const declaration = 'classes/Example.cls-meta.xml';
const profile = 'profiles/Example.profile-meta.xml';
const baseline = {
  devee: layout('Reference__c', '    <excludeButtons>Example</excludeButtons>\n'),
  qat: layout('Remittance__c', '    <excludeButtons>Sandbox</excludeButtons>\n'),
  production: layout('Bank__c', '    <excludeButtons>Production</excludeButtons>\n'),
};
const expected = Object.fromEntries(Object.entries(baseline).map(([key, xml]) => [key, placeStaffPaymentSection(xml)]));
const policy = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce');

function write(root, name, value) {
  const absolute = path.join(root, name);
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, value);
}
function fixture(cwd) {
  return Object.fromEntries(Object.keys(baseline).map(key => [key, Object.fromEntries(
    [['before', baseline[key]], ['after', expected[key]]].map(([phase, bytes]) => {
      const relative = `manifest/staff-payment-layout/${key}-${phase}.layout-meta.xml`;
      write(cwd, relative, bytes);
      return [phase, { path: relative, sha256: hash(bytes) }];
    }))]));
}

test('Payment placement inserts only missing fields with exact behavior and preserves native controls', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-payment-layout-'));
  try {
    const review = fixture(cwd);
    for (const key of Object.keys(review)) {
      const { before, after } = readPaymentLayoutPlacement(review[key], relative => path.join(cwd, relative));
      const additions = /    <layoutSections>\n        <customLabel>true<\/customLabel>[\s\S]*?    <\/layoutSections>\n/u.exec(after.toString())[0];
      assert.equal(after.toString().replace(additions, ''), before.toString());
      assert.match(additions, /<behavior>Edit<\/behavior>\s*<field>FX_Native_Currency__c<\/field>/u);
      assert.match(additions, /<behavior>Readonly<\/behavior>\s*<field>Payment_Date_USD__c<\/field>/u);
      const edits = after.toString().replace(/<excludeButtons>[^<]+/u, '<excludeButtons>Wrong');
      review[key].after.sha256 = hash(edits);
      write(cwd, review[key].after.path, edits);
      assert.throws(() => readPaymentLayoutPlacement(review[key], relative => path.join(cwd, relative)), /preserve every existing layout byte/u);
    }
    assert.throws(() => placeStaffPaymentSection(expected.devee), /already present/u);
    assert.throws(() => placeStaffPaymentSection(layout('Bank__c').replace('</Layout>\n', '</Other>\n')), /scoped native Layout export/u);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('Payment layout descriptors pin the exact raw inventory and scope out unrelated layouts and record types', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-payment-layout-review-'));
  try {
    const paymentLayoutPlacement = fixture(cwd);
    const review = {
      nativeProjection: PAYMENT_LAYOUT_PROJECTION, baselineMode: 'read-only-owned-tree-inventory', bootstrap: {},
      nativeInventories: Object.fromEntries(Object.entries(baseline).map(([key, xml]) => [key, {
        presentComponents: [PAYMENT_LAYOUT_ID],
        baseline: { files: inventoryFromFiles({ [PAYMENT_LAYOUT_PATH]: Buffer.from(xml) }).files },
      }])),
      paymentLayoutPlacement,
    };
    assert.equal(paymentLayoutPlacementDescriptors(review, [PAYMENT_LAYOUT_ID]), paymentLayoutPlacement);
    assert.throws(() => paymentLayoutPlacementDescriptors(review, [PAYMENT_LAYOUT_ID, 'Layout:Account-Custom']), /Payment schema and layout scope/u);
    assert.throws(() => paymentLayoutPlacementDescriptors(review, [PAYMENT_LAYOUT_ID, 'RecordType:Payment__c.Payable']), /Payment schema and layout scope/u);
    assert.throws(() => paymentLayoutPlacementDescriptors({ ...review, bootstrap: undefined }, [PAYMENT_LAYOUT_ID]), /Payment schema and layout scope/u);
    review.nativeInventories.qat.baseline.files[PAYMENT_LAYOUT_PATH].sha256 = hash(baseline.devee);
    assert.throws(() => paymentLayoutPlacementDescriptors(review, [PAYMENT_LAYOUT_ID]), /exact native layout inventory preimage/u);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

function packageXml(idList) {
  return Buffer.from(`<Package xmlns="${namespace}">${idList.map(id => {
    const [type, member] = id.split(':');
    return `<types><members>${member}</members><name>${type}</name></types>`;
  }).join('')}<version>67.0</version></Package>`);
}

test('the mixed native read verifies the local QAT layout postimage and separately retrieved Apex', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-payment-layout-inventory-'));
  const environment = policy.environments.find(({ key }) => key === 'qat');
  try {
    const component = 'ApexClass:Example';
    const paymentLayoutPlacement = fixture(cwd);
    const sourceFiles = { [PAYMENT_LAYOUT_PATH]: Buffer.from(expected.devee), [source]: Buffer.from('class Example {}\n'),
      [declaration]: Buffer.from('<ApexClass/>'), [profile]: Buffer.from('<Profile/>') };
    const finalInventory = inventoryFromFiles(sourceFiles);
    const paths = [source, declaration, PAYMENT_LAYOUT_PATH].sort();
    const pinned = { [profile]: finalInventory.files[profile] };
    const inventoryHash = projectedNativeInventoryHash(pinned, paths);
    const stableXml = packageXml([PAYMENT_LAYOUT_ID, 'Profile:Example']);
    const supplementalXml = packageXml([component]);
    write(cwd, 'sfdx-project.json', '{}');
    write(cwd, 'stable.xml', stableXml);
    write(cwd, 'supplemental.xml', supplementalXml);
    for (const [name, bytes] of Object.entries(sourceFiles)) write(cwd, path.join(policy.publication.sourceRoot, name), bytes);
    const plan = { paymentLayoutPlacement, finalInventory, review: { nativeProjection: PAYMENT_LAYOUT_PROJECTION,
      components: [{ id: PAYMENT_LAYOUT_ID, files: [PAYMENT_LAYOUT_PATH] }, { id: component, files: [source, declaration] }],
      inventoryManifests: { [inventoryHash]: { path: 'stable.xml', sha256: hash(stableXml),
        metadata: { path: 'supplemental.xml', sha256: hash(supplementalXml) } } } } };
    let observedLayout = expected.qat;
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      const files = directory === 'metadata' ? { [source]: sourceFiles[source], [declaration]: sourceFiles[declaration] }
        : { [PAYMENT_LAYOUT_PATH]: observedLayout, [profile]: sourceFiles[profile] };
      for (const [name, bytes] of Object.entries(files)) write(project, path.join(directory, name), bytes);
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const verify = () => provider.verifyInventory(environment, { plan, expectedInventory: pinned, expectedInventoryHash: inventoryHash,
      nativeExport: true, nativeBootstrap: true, projectedNativeInventory: true, projectionPaths: paths });
    assert.equal(verify().inventoryHash, inventoryHash);
    observedLayout = expected.devee;
    assert.throws(verify, /projection differs from the exact reviewed source/u);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
