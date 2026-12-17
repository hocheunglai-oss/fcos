import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const limits=Object.freeze({total:3200000,gzip:1100000,chunk:720000,compressedChunk:215000,worker:1300000,compressedWorker:400000});

export function checkOutlookAssets(entries) {
  assert.ok(entries.length > 0, 'The isolated Outlook bundle is missing.');
  const workers=entries.filter(({name})=>/^pdf\.worker\.min-[\w-]+\.mjs$/.test(name));
  assert.equal(workers.length,1,'Outlook must emit one isolated PDF worker.');
  const totals={bytes:0,gzip:0};
  for (const {name,bytes,gzip} of entries) {
    const worker=workers[0].name===name;
    assert.ok(bytes<=(worker?limits.worker:limits.chunk), 'Outlook asset exceeds its byte budget: '+name);
    assert.ok(gzip<=(worker?limits.compressedWorker:limits.compressedChunk), 'Outlook asset exceeds its compressed budget: '+name);
    totals.bytes+=bytes;
    totals.gzip+=gzip;
  }
  assert.ok(totals.bytes<=limits.total&&totals.gzip<=limits.gzip,'Outlook exceeds its aggregate JavaScript budget.');
  return totals;
}

export function checkOutlookGraph(manifest) {
  const entries=['outlook/nom-b.html','outlook/nom-b-review.html'];
  const preview='src/outlook/PdfPreview.jsx';
  const generator=Object.keys(manifest).find(key=>/^outlook\/assets\/jspdf\.es(?:\.min)?-[\w-]+\.js$/.test(manifest[key]?.file));
  assert.ok(manifest[preview]?.isDynamicEntry && manifest[generator]?.isDynamicEntry,'Outlook must defer the PDF renderer and generator.');
  const visited=new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const item=manifest[key];
    assert.ok(item?.file?.startsWith('outlook/assets/'),'Outlook initial entry references an asset outside its bundle.');
    assert.ok(key!==preview && key!==generator && !(item.assets||[]).some(file=>file.includes('pdf.worker')),'Outlook loaded a PDF dependency before source preview.');
    for (const dependency of item.imports||[]) visit(dependency);
  }
  for (const entry of entries) visit(entry);
}

export async function verifyOutlookBuild(dist) {
  const target=join(dist,'outlook','assets');
  const names=(await readdir(target)).filter(name=>/\.m?js$/.test(name));
  checkOutlookGraph(JSON.parse(await readFile(join(dist,'outlook','.vite','manifest.json'),'utf8')));
  for (const page of ['nom-b.html','nom-b-review.html']) {
    const html=await readFile(join(dist,'outlook',page),'utf8');
    const script=html.match(/<script type="module"[^>]*src="\/outlook\/assets\/([^"]+)"[^>]*>/);
    assert.ok(script && names.includes(script[1]),'Outlook entry did not emit an isolated script: '+page);
  }
  const index=await readFile(join(dist,'index.html'),'utf8');
  assert.ok(!index.includes('/outlook/assets/'),'FCOS initial HTML loads Outlook assets.');
  return checkOutlookAssets(await Promise.all(names.map(async name=>{
    const data=await readFile(join(target,name));
    return {name,bytes:data.length,gzip:gzipSync(data).length};
  })));
}
