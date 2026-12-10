import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { components, nativeDrift, prepareProformaPdfPromotionSource } from '../../scripts/lib/rapid-release/proforma-pdf-promotion-source.mjs';

const evidence=process.env.FCOS_PROFORMA_PDF_MIRROR_EVIDENCE;
test('package has the exact component scope and excludes native drift',()=>{
  assert.equal(components.length,14);
  const paths=components.flatMap(c=>c.files);
  assert.equal(new Set(paths).size,30);
  for (const path of Object.keys(nativeDrift)) assert.ok(!paths.includes(path));
});
test('rejects changed mirror evidence before materializing anything',()=>{
  const temp=mkdtempSync(join(tmpdir(),'pdf-source-test-'));
  try {const input=join(temp,'tree.json');writeFileSync(input,'{}');assert.throws(()=>prepareProformaPdfPromotionSource({cwd:process.cwd(),directory:join(temp,'out'),mirrorTreeFile:input}),/PROFORMA_PDF_MIRROR_EVIDENCE_CHANGED/);assert.equal(existsSync(join(temp,'out')),false);} finally {rmSync(temp,{recursive:true,force:true});}
});
test('materializes exact owned baseline, new pages and bounded package', {skip:!evidence},()=>{
  const temp=mkdtempSync(join(tmpdir(),'pdf-source-test-'));
  try {
    const result=prepareProformaPdfPromotionSource({cwd:process.cwd(),directory:join(temp,'out'),mirrorTreeFile:evidence});
    assert.equal(Object.keys(result.preInventory.files).length,1226);
    assert.equal(Object.keys(result.postInventory.files).length,1228);
    assert.equal(Object.keys(result.plan.finalInventory.files).length,30);
    assert.equal(existsSync(join(result.preRoot,'pages/FcosBuyerProforma.page')),false);
    assert.equal(existsSync(join(result.postRoot,'pages/FcosBuyerProforma.page')),true);
    for(const path of Object.keys(nativeDrift)) assert.deepEqual(readFileSync(join(result.preRoot,path)),readFileSync(join(result.postRoot,path)));
    assert.equal(result.plan.manifest.length,14);
  } finally {rmSync(temp,{recursive:true,force:true});}
});
