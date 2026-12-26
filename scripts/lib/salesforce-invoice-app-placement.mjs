import { readFileSync } from 'node:fs';
import { parseDocument, QuoteType, Tokenizer } from 'htmlparser2';
import { salesforcePromotionHash as hash } from './salesforce-promotion-journal.mjs';

const apps = Object.freeze({ devee: 'FCB', qat: 'FCB', production: 'FCB_BT' });
const pages = Object.freeze({
  Invoice__c: 'FCOS_DEVEE_Invoice_Launcher_Buyer',
  Supplier_Invoice__c: 'FCOS_DEVEE_Invoice_Launcher_Supplier',
});
const components = [
  'ApexClass:FcosTradeProformaService', 'ApexClass:FcosTradeProformaServiceTest',
  ...Object.values(pages).map(page => `FlexiPage:${page}`),
  'LightningComponentBundle:fcosTradeInvoiceActions',
].sort();
const xmlNamespace = 'http://soap.sforce.com/2006/04/metadata';
const isDigest = value => /^[a-f0-9]{64}$/u.test(value || '');
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = message => { throw new Error(`Invoice app placement: ${message}`); };
const tags = node => node.children.filter(child => child.type === 'tag');
const text = (node, name) => tags(node).find(child => child.name === name)?.children
  .map(child => child.data || '').join('');

function assertCompleteXml(xml) {
  const stack = [];
  let opening, attributes;
  const noop = () => {};
  const invalid = () => fail('Unsupported or invalid XML.');
  // The DOM parser recovers unmatched tags. Check token closure and attribute
  // boundaries first so the reviewed app cannot rely on that recovery.
  const tokenizer = new Tokenizer({ xmlMode: true, decodeEntities: true }, {
    onopentagname(start, end) { opening = xml.slice(start, end); attributes = new Set(); },
    onopentagend() { stack.push(opening); opening = undefined; },
    onselfclosingtag() { opening = undefined; },
    onclosetag(start, end) { if (stack.pop() !== xml.slice(start, end).trim()) invalid(); },
    onattribname(start, end) {
      const name = xml.slice(start, end);
      if (attributes.has(name)) invalid();
      attributes.add(name);
    },
    onattribend(quote) { if (![QuoteType.Single, QuoteType.Double].includes(quote)) invalid(); },
    onend() { if (opening || stack.length) invalid(); },
    ondeclaration: invalid, oncdata: invalid, oncomment: noop, onprocessinginstruction: noop,
    onattribdata: noop, onattribentity: noop, ontext: noop, ontextentity: noop,
  });
  tokenizer.write(xml);
  tokenizer.end();
}

function appDocument(xml) {
  if (/<!DOCTYPE|<!ENTITY|xml:space/iu.test(xml)) fail('Unsupported or invalid XML.');
  assertCompleteXml(xml);
  const document = parseDocument(xml, { xmlMode: true, decodeEntities: true });
  const [root, ...others] = tags(document);
  const unexpectedOuter = document.children.some(node => node !== root
    && !(node.type === 'text' && !node.data.trim())
    && !(node.type === 'directive' && node.name === '?xml' && document.children[0] === node));
  if (!root || others.length || unexpectedOuter || root.name !== 'CustomApplication'
    || root.attribs.xmlns !== xmlNamespace || Object.keys(root.attribs).length !== 1) fail('Expected one CustomApplication.');
  return root;
}

function definition(node, excluded = new Set()) {
  if (!node.children) return [node.type, node.data];
  const hasElements = tags(node).length > 0;
  return [node.type, node.name, Object.entries(node.attribs || {}).sort(),
    node.children.filter(child => !excluded.has(child)
      && !(hasElements && child.type === 'text' && !child.data.trim()))
      .map(child => definition(child))];
}

function placement(root) {
  const overrides = tags(root).filter(row => ['actionOverrides', 'profileActionOverrides'].includes(row.name))
    .filter(row => Object.hasOwn(pages, text(row, 'pageOrSobjectType') || ''));
  const objects = new Set();
  for (const row of overrides) {
    const object = text(row, 'pageOrSobjectType');
    const expected = { actionName: 'View', content: pages[object], formFactor: 'Large',
      pageOrSobjectType: object, profile: 'Admin' };
    const children = tags(row);
    const values = Object.fromEntries(children.map(child => [child.name, text(row, child.name)]));
    const fields = [...Object.keys(expected), 'type'].sort();
    if (row.name !== 'profileActionOverrides' || Object.keys(row.attribs).length
      || children.length !== fields.length || !equal(Object.keys(values).sort(), fields)
      || children.some(child => Object.keys(child.attribs).length || child.children.length !== 1
        || child.children[0].type !== 'text')
      || Object.entries(expected).some(([name, value]) => values[name] !== value)
      || !/^flexipage$/iu.test(values.type) || objects.has(object)) fail('Unexpected or conflicting invoice override.');
    objects.add(object);
  }
  return new Set(overrides);
}

export function assertInvoiceAppPlacementXml(beforeXml, afterXml, { environmentKey }) {
  if (!Object.hasOwn(apps, environmentKey)) fail('Unknown environment.');
  const before = appDocument(beforeXml), after = appDocument(afterXml);
  const oldOverrides = placement(before), newOverrides = placement(after);
  if (newOverrides.size !== 2) fail('Expected both desktop invoice overrides.');
  if (environmentKey === 'devee') {
    if (oldOverrides.size !== 2 || !equal(definition(before), definition(after))) fail('DEVEE placement differs from its verified baseline.');
  } else if (oldOverrides.size !== 0 || !equal(definition(before), definition(after, newOverrides))) {
    fail('Placement must preserve all existing application metadata.');
  }
}

const buyerPage = 'FCOS_Buyer_Invoice_Sales_Support';
const buyerMembers = ['FlexiPage:' + buyerPage, 'LightningComponentBundle:fcosInvoiceListPage', 'LightningComponentBundle:fcosInvoiceRelated'];
const buyerPins = {
  "devee": [
    "0062a6e16905b7722de945f7b7f9896f510a1e421b71435461a39bbac177018c",
    "b818efb28c9bef88da4b3f1984c4c77c1e7e57cccbf7434f501741577874daeb"
  ],
  "qat": [
    "05ee50779eb94c687edbdefde55a4edf55eaa2cdf556a2c857956a8e02dcfd04",
    "27d4adf5fe64587cd77b8c7124bc516bfabb92f77ab49e7502b73bedd4e43a36"
  ],
  "production": [
    "335420bc41adb15f88fd7e3f0be1b1fc6027900ee860bba47c332199f005662e",
    "22ad063f6a99b8d36faad40a2031c7779737b22f4a6e73cb6625881fdd9de1b4"
  ]
};

export function assertBuyerAssignment(beforeXml, afterXml) {
  const before = appDocument(beforeXml), after = appDocument(afterXml);
  placement(before);
  const rows = tags(after).filter(row => row.name === 'profileActionOverrides' && text(row, 'content') === buyerPage);
  const expected = { actionName: 'View', content: buyerPage, formFactor: 'Large',
    pageOrSobjectType: 'Invoice__c', type: 'Flexipage', profile: 'Sales Support' };
  if (rows.length !== 1 || Object.keys(rows[0].attribs).length
    || !equal(tags(rows[0]).map(child => child.name), Object.keys(expected))
    || tags(rows[0]).some(child => Object.keys(child.attribs).length || child.children.length !== 1
      || child.children[0].type !== 'text' || child.children[0].data !== expected[child.name])
    || !equal(definition(before), definition(after, new Set(rows)))) fail('Expected only the reviewed desktop Sales Support assignment.');
}

export function isBuyerAssignment(plan) {
  return plan.invoiceAppPlacement?.devee?.buyer === true;
}

export function invoiceAppPlacementDescriptors(review, manifest) {
  const declared = review.invoiceAppPlacement;
  if (declared === undefined) return undefined;
  const buyer = equal([...manifest].sort(), buyerMembers);
  if (buyer && (review.sourceTreeHash !== '26030ed78454afad866f005de0ebbdfe335e9a767c3ca5dc53f0f50491a98508'
    || review.baselineCommit !== 'cf857c19b0be64abb636cd6820ea0029c0c9a4f3'
    || review.nativeProjection !== 'schema-free-apex-lightning' || review.orgBaselines
    || Object.keys(apps).some(key => !equal(review.nativeInventories?.[key]?.presentComponents, [])))) fail('Buyer source changed.');
  if (!declared || !equal(Object.keys(declared).sort(), Object.keys(apps).sort())
    || (!buyer && !equal([...manifest].sort(), components)) || review.bootstrap || review.permissionSets?.length
    || review.baselineMode !== 'read-only-owned-tree-inventory') fail('Expected the exact invoice package and all three orgs.');
  return Object.fromEntries(Object.entries(apps).map(([key, app]) => {
    const descriptor = declared[key];
    if (!descriptor || !equal(Object.keys(descriptor).sort(), ['after', 'before'])) fail('Invalid application descriptor.');
    for (const phase of ['before', 'after']) {
      const file = descriptor[phase];
      if (!file || !equal(Object.keys(file).sort(), ['path', 'sha256']) || !isDigest(file.sha256)
        || (buyer && file.sha256 !== buyerPins[key][phase === 'before' ? 0 : 1])
        || file.path !== `manifest/${buyer ? 'buyer-invoice-sales-support' : 'invoice-launcher-placement'}/${key}-${phase}.app-meta.xml`) fail('Invalid application artifact.');
    }
    return [key, { app, ...descriptor, ...(buyer && { buyer: true }) }];
  }));
}

export function readInvoiceAppPlacement(descriptor, environmentKey, resolveSource) {
  const files = {};
  for (const phase of ['before', 'after']) {
    const artifact = descriptor[phase];
    const bytes = readFileSync(resolveSource(artifact.path));
    if (hash(bytes) !== artifact.sha256) fail('Reviewed application artifact changed.');
    files[phase] = bytes;
  }
  if (descriptor.buyer) assertBuyerAssignment(files.before.toString('utf8'), files.after.toString('utf8'));
  else assertInvoiceAppPlacementXml(files.before.toString('utf8'), files.after.toString('utf8'), { environmentKey });
  return files;
}

export function assertInvoiceAppPlacementReadback(expected, actual, buyer = false) {
  const recorded = appDocument(expected.toString('utf8'));
  const observed = appDocument(actual.toString('utf8'));
  if (buyer) {
    // Salesforce can insert the new profile entry in its own order.
    // Only that exact row may move. Preserve all pre-existing rows in order.
    const split = root => {
      const rows = tags(root).filter(row => row.name === 'profileActionOverrides' && text(row, 'content') === buyerPage);
      return [definition(root, new Set(rows)), rows.map(row => definition(row))];
    };
    if (!equal(split(recorded), split(observed))) fail('Sales Support application readback changed.');
    return;
  }
  const recordedRows = placement(recorded);
  const observedRows = placement(observed);
  if (recordedRows.size !== observedRows.size
    || !equal(definition(recorded, recordedRows), definition(observed, observedRows))) fail('Native application readback differs from the reviewed checkpoint.');
}
