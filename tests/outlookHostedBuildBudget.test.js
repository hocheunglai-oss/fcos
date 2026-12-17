import assert from 'node:assert/strict';
import test from 'node:test';
import { checkOutlookAssets } from '../scripts/lib/outlook-build-budget.mjs';

const worker={name:'pdf.worker.min-Az0.mjs',bytes:1265413,gzip:376093};
const app={name:'nom-b-ABc.js',bytes:480000,gzip:125000};

test('standalone Outlook JavaScript and its worker have separate bounded budgets',()=>{
  assert.deepEqual(checkOutlookAssets([worker,app]),{bytes:1745413,gzip:501093});
  assert.throws(()=>checkOutlookAssets([app]),/one isolated PDF worker/);
  assert.throws(()=>checkOutlookAssets([worker,{...app,bytes:720001}]),/byte budget/);
  assert.throws(()=>checkOutlookAssets([worker,{...app,gzip:215001}]),/compressed budget/);
  assert.throws(()=>checkOutlookAssets([worker,...Array.from({length:5},(_,index)=>({...app,name:`chunk-${index}.js`}))]),/aggregate/);
});

test('the Outlook initial HTML entries cannot statically import PDF assets',async()=>{
  const {checkOutlookGraph}=await import('../scripts/lib/outlook-build-budget.mjs');
  const pane='outlook/nom-b.html';
  const review='outlook/nom-b-review.html';
  const preview='src/outlook/PdfPreview.jsx';
  const generator='node_modules/jspdf/dist/jspdf.es.min.js';
  const item=(name,options={})=>({file:`outlook/assets/${name}.js`,...options});
  const manifest={
    [pane]:item('pane',{dynamicImports:[preview,generator]}),
    [review]:item('review'),
    [preview]:item('preview',{isDynamicEntry:true}),
    [generator]:item('jspdf.es.min-hash',{isDynamicEntry:true}),
  };
  assert.doesNotThrow(()=>checkOutlookGraph(manifest));
  for (const dependency of [preview,generator]) {
    assert.throws(()=>checkOutlookGraph({...manifest,[pane]:item('pane',{imports:[dependency]})}),/before source preview/);
  }
});
