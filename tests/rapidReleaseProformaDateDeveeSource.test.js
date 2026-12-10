import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareProformaDateSource, verifyProformaDateBundle, candidateSha, liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';

const names = ['fcbInvoiceForm.html','fcbInvoiceForm.js','fcbInvoiceForm.js-meta.xml','invoicePaymentTerms.js','invoiceVesselText.js'];

test('reconstructs exact candidate and scopes validation to only the reviewed bundle', () => {
  const directory = mkdtempSync(join(tmpdir(),'proforma-date-test-'));
  try {
    const result = prepareProformaDateSource({cwd:process.cwd(),directory});
    assert.equal(result.candidateSha,candidateSha); assert.equal(result.liveSha,liveSha);
    assert.deepEqual(result.plan.manifest,['LightningComponentBundle:fcbInvoiceForm']);
    assert.equal(result.plan.binding.testPlan.minimumTests,6);
    const root = join(directory,'force-app/main/default/lwc/fcbInvoiceForm');
    assert.deepEqual(readdirSync(root).sort(), [...names].sort());
    const rows = names.map(name => ({FilePath:`lwc/fcbInvoiceForm/${name}`,Source:readFileSync(join(root,name),'utf8')}));
    assert.match(verifyProformaDateBundle(rows,'post'),/^[a-f0-9]{64}$/);
    assert.throws(() => verifyProformaDateBundle(rows,'pre'),/BUNDLE_DIFFERS/);
    const preimage = rows.map(row => {
      if (!row.FilePath.endsWith('/fcbInvoiceForm.js')) return row;
      return { ...row, Source: row.Source.replace('[event.target.dataset.field]: event.target.value || null',
        '[event.target.dataset.field]: event.detail.value || null').replace('[field]: event.target.value || null',
        '[field]: event.detail.value || null') };
    });
    const before = verifyProformaDateBundle(preimage, 'pre');
    assert.equal(verifyProformaDateBundle(preimage.map(row => ({ ...row, Source: row.Source.trimEnd() })), 'pre'), before);
    assert.throws(() => verifyProformaDateBundle(preimage, 'post'), /BUNDLE_DIFFERS/);
    assert.throws(() => verifyProformaDateBundle([...rows.slice(0,4),rows[0]],'post'),/BUNDLE_INCOMPLETE/);
    rows[0].Source += 'x'; assert.throws(() => verifyProformaDateBundle(rows,'post'),/BUNDLE_DIFFERS/);
  } finally {rmSync(directory,{recursive:true,force:true});}
});
