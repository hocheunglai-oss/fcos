import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { prepareProformaLifecycleSource } from '../scripts/lib/rapid-release/proforma-lifecycle-source.mjs';
import { assertProformaLifecycleNativeInventory as verify, lifecycleNativeBeforeDigest, lifecycleNativeAfterDigest } from '../scripts/lib/rapid-release/proforma-lifecycle-inventory.mjs';
const manifest = `<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n    <types>\n        <members>FcosBuyerInvoiceValuationV2</members>\n        <members>FcosBuyerInvoiceValuationV2Test</members>\n        <members>FcosTradeDocumentValuationV2</members>\n        <members>InvoiceController</members>\n        <name>ApexClass</name>\n    </types>\n    <types>\n        <members>InvoiceTrigger</members>\n        <name>ApexTrigger</name>\n    </types>\n    <types>\n        <members>fcbInvoiceForm</members>\n        <members>fcbStemProcessing</members>\n        <name>LightningComponentBundle</name>\n    </types>\n    <version>67.0</version>\n</Package>\n`;

test('checks exact DEVEE preimage and candidate postimage, warnings, mutations and scope', () => {
  const tmp=mkdtempSync(join(tmpdir(),'lifecycle-inventory-'));
  try {
    const source=join(tmp,'source'); mkdirSync(source);
    prepareProformaLifecycleSource({cwd:process.cwd(),directory:source});
    const after=join(tmp,'after'); cpSync(join(source,'force-app/main/default'),after,{recursive:true});
    writeFileSync(join(after,'package.xml'),manifest);
    assert.equal(verify({directory:after,phase:'after',messages:[]}).inventoryDigest,lifecycleNativeAfterDigest);
    const paths=Object.keys(JSON.parse(readFileSync('config/proforma-lifecycle/files.json','utf8')));
    const before=join(tmp,'before'); mkdirSync(before);
    for(const path of paths) {
      let b=execFileSync('git',['show',`a099f53aa5468fc9733af8d3ce106c7f7c64d542:force-app/main/default/${path}`]);
      if ((!path.endsWith('-meta.xml') || path==='lwc/fcbStemProcessing/fcbStemProcessing.js-meta.xml') && b.at(-1)===10) b=b.subarray(0,b.length-1);
      mkdirSync(dirname(join(before,path)),{recursive:true}); writeFileSync(join(before,path),b);
    }
    writeFileSync(join(before,'package.xml'),manifest);
    assert.equal(verify({directory:before,phase:'before',messages:[]}).inventoryDigest,lifecycleNativeBeforeDigest);
    assert.throws(()=>verify({directory:after,phase:'after',messages:[{problem:'warning'}]}),/MESSAGES_CHANGED/);
    writeFileSync(join(after,'extra.cls'),'');
    assert.throws(()=>verify({directory:after,phase:'after',messages:[]}),/SCOPE_CHANGED/);
    rmSync(join(after,'extra.cls'));
    writeFileSync(join(after,paths[0]),'changed');
    assert.throws(()=>verify({directory:after,phase:'after',messages:[]}),/CONTENT_CHANGED/);
    assert.throws(()=>verify({directory:before,phase:'after',messages:[]}),/CONTENT_CHANGED/);
  } finally {rmSync(tmp,{recursive:true,force:true});}
});
