import { readFileSync } from 'node:fs';
import { parseDocument } from 'htmlparser2';
import { salesforcePromotionHash as hash } from './salesforce-promotion-journal.mjs';

export const PAYMENT_LAYOUT_PROJECTION = 'staff-payment-fx';
export const PAYMENT_LAYOUT_ID = 'Layout:Payment__c-Payment Layout';
export const PAYMENT_LAYOUT_PATH = 'layouts/Payment__c-Payment Layout.layout-meta.xml';
const stemLayout = 'Layout:STEM__c-STEM Layout';
const environments = ['devee', 'production', 'qat'];
const left = [
  ['FX_Native_Currency__c', 'Edit'],
  ['Payment_Native_Amount__c', 'Edit'],
  ['Buyer_Invoice__c', 'Edit'],
  ['Bank__c', 'Edit'],
  ['Reference__c', 'Edit'],
  ['Remittance__c', 'Edit'],
];
const right = [
  ['Cash_Valuation_Status__c', 'Readonly'],
  ['Payment_Date_USD__c', 'Readonly'],
  ['Payment_FX_Rate__c', 'Readonly'],
  ['Payment_FX_Effective_From__c', 'Readonly'],
  ['Payment_FX_Effective_To__c', 'Readonly'],
];
const label = 'Actual payment and FX reporting';
const qualifier = 'Reviewed Payment layout placement';
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = message => { throw new Error(qualifier + ': ' + message); };
const tags = node => node.children.filter(child => child.type === 'tag');
const text = node => node.children.map(child => child.data || '').join('');
const digest = value => /^[a-f0-9]{64}$/u.test(value || '');

// The native preimage is raw provider evidence. The candidate is admitted only
// when an exact insertion into those bytes reproduces the entire postimage.
export function placeStaffPaymentSection(before) {
  if (typeof before !== 'string' || /\r|<!|<\?[^x]/u.test(before)
      || !before.endsWith('</Layout>\n')) fail('Expected the scoped native Layout export.');
  const [root, ...others] = tags(parseDocument(before, { xmlMode: true }));
  if (root?.name !== 'Layout' || others.length
      || !equal(root.attribs, { xmlns: 'http://soap.sforce.com/2006/04/metadata' })) {
    fail('Expected exactly one Salesforce Layout.');
  }
  const sections = tags(root).filter(child => child.name === 'layoutSections');
  const existing = sections.flatMap(layout => tags(layout).filter(child => child.name === 'layoutColumns'))
    .flatMap(column => tags(column).filter(child => child.name === 'layoutItems'))
    .flatMap(item => tags(item).filter(child => child.name === 'field').map(text));
  const required = [...left, ...right];
  if (!sections.length || sections.some(layout => tags(layout).some(child => child.name === 'label' && text(child) === label))
      || required.some(([name]) => existing.filter(field => field === name).length > 1)) {
    fail('The reviewed section is already present or a reviewed field has duplicate placements.');
  }
  const column = fields => [
    '        <layoutColumns>',
    ...fields.filter(([name]) => !existing.includes(name)).flatMap(([name, behavior]) => [
      '            <layoutItems>',
      '                <behavior>' + behavior + '</behavior>',
      '                <field>' + name + '</field>',
      '            </layoutItems>',
    ]),
    '        </layoutColumns>',
  ];
  const section = [
    '    <layoutSections>',
    '        <customLabel>true</customLabel>',
    '        <detailHeading>true</detailHeading>',
    '        <editHeading>true</editHeading>',
    '        <label>' + label + '</label>',
    ...column(left), ...column(right),
    '        <style>TwoColumnsTopToBottom</style>',
    '    </layoutSections>',
    '',
  ].join('\n');
  const closing = '    </layoutSections>\n';
  const index = before.indexOf(closing);
  if (index < 0 || before.split(closing).length - 1 !== sections.length) fail('Layout sections cannot be located exactly.');
  const insertion = index + closing.length;
  return before.slice(0, insertion) + section + before.slice(insertion);
}

export function reviewedInlineLayoutIds(review, componentIds) {
  return new Set(['schema-free-layout', PAYMENT_LAYOUT_PROJECTION].includes(review.nativeProjection)
    ? componentIds.filter(id => id.startsWith('Layout:')) : []);
}

export function paymentLayoutPlacementDescriptors(review, manifest) {
  const placement = review.paymentLayoutPlacement;
  if (placement === undefined && review.nativeProjection !== PAYMENT_LAYOUT_PROJECTION) return undefined;
  if (!placement || !equal(Object.keys(placement).sort(), environments) || review.nativeProjection !== PAYMENT_LAYOUT_PROJECTION
      || !review.bootstrap || review.baselineMode !== 'read-only-owned-tree-inventory' || !review.nativeInventories
      || review.invoiceAppPlacement || !manifest.includes(PAYMENT_LAYOUT_ID)
      || manifest.some(id => id.startsWith('Layout:') && ![PAYMENT_LAYOUT_ID, stemLayout].includes(id))
      || manifest.some(id => /^(?:RecordType|Profile):/u.test(id))) {
    fail('Expected the reviewed staff Payment schema and layout scope in all three orgs.');
  }
  for (const key of environments) {
    const descriptor = placement[key];
    if (!descriptor || !equal(Object.keys(descriptor).sort(), ['after', 'before'])) fail('Invalid layout descriptor.');
    for (const phase of ['before', 'after']) {
      const artifact = descriptor[phase];
      if (!artifact || !equal(Object.keys(artifact).sort(), ['path', 'sha256']) || !digest(artifact.sha256)
          || artifact.path !== `manifest/staff-payment-layout/${key}-${phase}.layout-meta.xml`) fail('Invalid layout artifact.');
    }
    if (!review.nativeInventories[key]?.presentComponents?.includes(PAYMENT_LAYOUT_ID)
        || review.nativeInventories[key]?.baseline?.files?.[PAYMENT_LAYOUT_PATH]?.sha256 !== descriptor.before.sha256) {
      fail('The placement must start from the exact native layout inventory preimage.');
    }
  }
  return placement;
}

export function readPaymentLayoutPlacement(descriptor, resolveSource) {
  const files = {};
  for (const phase of ['before', 'after']) {
    const artifact = descriptor[phase];
    const bytes = readFileSync(resolveSource(artifact.path));
    if (hash(bytes) !== artifact.sha256 || !Buffer.from(bytes.toString('utf8')).equals(bytes)) fail('Reviewed layout bytes changed.');
    files[phase] = bytes;
  }
  if (!Buffer.from(placeStaffPaymentSection(files.before.toString('utf8'))).equals(files.after)) {
    fail('The exact addition must preserve every existing layout byte and control order.');
  }
  return files;
}
