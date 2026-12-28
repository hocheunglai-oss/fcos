import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkOutlookAssets } from '../scripts/lib/outlook-build-budget.mjs';
import { startupContentSecurityPolicy } from '../scripts/lib/outlook-startup-policy.mjs';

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

test('FCOS serves the startup pages with the signed pilot framing policy and no SPA rewrite', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const catchall = new RegExp('^' + config.rewrites.find(rule => rule.destination === '/index.html').source + '$');
  for (const path of ['/outlook/nom-b-startup.html', '/outlook/nom-b-startup-review.html']) {
    assert.equal(catchall.test(path), false);
    assert.deepEqual(Object.fromEntries(config.headers.find(rule => rule.source === path).headers.map(
      ({ key, value }) => [key, value])),
    {
      'Content-Security-Policy': startupContentSecurityPolicy,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
  }
  assert.equal(catchall.test('/api/outlook/nom-b-startup-identity'), false);
  assert.equal(catchall.test('/settings'), true);
  assert.equal(config.git.deploymentEnabled, false);
});

test('the generated protected Outlook add-in exposes the Message Read button on its own origin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fcos-outlook-manifest-'));
  const file = join(dir, 'pilot.xml');
  const origin = 'https://fcos-reviewed-example.vercel.app';
  const render = (url) => spawnSync(process.execPath, ['scripts/render-outlook-nom-b-manifest.mjs', url, file]);
  try {
    assert.notEqual(render('https://fcos.fcuno.com').status, 0);
    assert.equal(render(origin).status, 0);
    const xml = readFileSync(file, 'utf8');
    assert.match(xml, /<Version>1\.0\.0\.1<\/Version>/u);
    assert.match(xml, /<ExtensionPoint xsi:type="MessageReadCommandSurface">/u);
    assert.match(xml, /<Action xsi:type="ShowTaskpane"><SourceLocation resid="NomB\.Pane"\/>/u);
    assert.match(xml, /<Permissions>ReadItem<\/Permissions>/u);
    assert.ok(xml.includes(`<bt:Url id="NomB.Pane" DefaultValue="${origin}/outlook/nom-b.html"/>`));
    assert.notEqual(render(origin).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the filing pane permits the Microsoft identity origin only for connections and child frames', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const policy = (path) => {
    const header = config.headers.find(rule => rule.source === path).headers.find(({ key }) => key === 'Content-Security-Policy');
    return Object.fromEntries(header.value.split(';').map(value => value.trim().split(/\s+/u))
      .map(([directive, ...origins]) => [directive, origins]));
  };
  const login = 'https://login.microsoftonline.com';
  const pane = policy('/outlook/nom-b.html');
  const review = policy('/outlook/nom-b-review.html');
  assert.deepEqual(Object.keys(pane).filter(key => pane[key].includes(login)).sort(), ['connect-src', 'frame-src']);
  assert.deepEqual(pane['frame-src'], ["'self'", login]);
  assert.deepEqual(pane['connect-src'].filter(origin => origin !== login), review['connect-src']);
  assert.deepEqual(pane['script-src'], review['script-src']);
  assert.deepEqual(pane['frame-ancestors'], ['https://outlook.cloud.microsoft', 'https://outlook.office.com', 'https://outlook.office365.com']);
  assert.deepEqual(review['frame-ancestors'], ["'none'"]);
  assert.ok(Object.values(review).every(origins => !origins.includes(login)));
});

test('explicit Production manifest mode pins the filing pane and leaves the Preview add-in distinct', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fcos-outlook-production-manifest-'));
  const file = join(dir, 'pilot.xml');
  const origin = 'https://fcos.fcuno.com';
  const render = (url) => spawnSync(process.execPath, ['scripts/render-outlook-nom-b-manifest.mjs', url, file, '--production-pilot']);
  try {
    for (const url of [origin + '/', origin + '/outlook/nom-b.html', origin + '?extra=1', 'http://fcos.fcuno.com',
      'https://fcos-reviewed-example.vercel.app', 'https://fcos.fcuno.com.example.test']) {
      assert.notEqual(render(url).status, 0, url);
    }
    assert.equal(render(origin).status, 0);
    const xml = readFileSync(file, 'utf8');
    assert.match(xml, /<Id>3d3cafb1-9740-54f5-a4f4-b8ce5b3c3fec<\/Id>/u);
    assert.match(xml, /<Permissions>ReadItem<\/Permissions>/u);
    assert.match(xml, /<ExtensionPoint xsi:type="MessageReadCommandSurface">/u);
    assert.ok(xml.includes(`<AppDomain>${origin}</AppDomain>`));
    assert.ok(xml.includes(`<bt:Url id="NomB.Pane" DefaultValue="${origin}/outlook/nom-b.html"/>`));
    assert.doesNotMatch(xml, /nom-b-startup|vercel\.app|ReadWrite|1a222c7f-074c-4719-8273-55739554592a/u);
    assert.notEqual(render(origin).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
