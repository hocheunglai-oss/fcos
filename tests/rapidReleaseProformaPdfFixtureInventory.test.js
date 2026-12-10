import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertProformaPdfFixtureInventory } from '../scripts/lib/rapid-release/proforma-pdf-qat-fixture-inventory.mjs';
import { fixtureComponents } from '../scripts/lib/rapid-release/proforma-pdf-qat-fixture-source.mjs';

const fixtureFiles = fixtureComponents.flatMap(component => component.files);
const baseline = Object.fromEntries(fixtureFiles.map(file => [file, Buffer.from(file.endsWith('.xml')
  ? '<?xml version="1.0"?><ApexClass><apiVersion>67.0</apiVersion><status>Active</status></ApexClass>\n'
  : '@isTest class Example {\n}\n')]));
const verify = overrides => assertProformaPdfFixtureInventory({ stage: 'devee', phase: 'before', files: baseline,
  messages: [], beforeFiles: baseline, afterFiles: baseline, ...overrides });

describe('PDF fixture native inventory', () => {
  it('accepts only expected classes with narrow transport formatting', () => {
    const files = Object.fromEntries(Object.entries(baseline).map(([file, bytes]) => [file,
      Buffer.from(bytes.toString().replace(/\n/g, '\r\n').replace(/\r\n$/, ''))]));
    assert.match(verify({ files }), /^[a-f0-9]{64}$/);
  });
  it('rejects altered class, metadata semantics, extras and diagnostics', () => {
    const file = fixtureFiles[0];
    assert.throws(() => verify({ files: { ...baseline, [file]: Buffer.from('@isTest class Changed {}') } }));
    const meta = fixtureFiles[1];
    assert.throws(() => verify({ files: { ...baseline, [meta]: Buffer.from(baseline[meta].toString().replace('Active', 'Deleted')) } }));
    assert.throws(() => verify({ files: { ...baseline, 'classes/Extra.cls': Buffer.from('') } }));
    assert.throws(() => verify({ messages: [{ problem: 'unexpected' }] }));
  });
  it('requires the correct preimage and postimage', () => {
    const afterFiles = { ...baseline, [fixtureFiles[0]]: Buffer.from('@isTest class Updated {}\n') };
    assert.throws(() => verify({ phase: 'after', afterFiles }));
    assert.match(verify({ phase: 'after', afterFiles, files: afterFiles }), /^[a-f0-9]{64}$/);
  });
});
