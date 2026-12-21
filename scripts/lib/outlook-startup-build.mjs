import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { checkOutlookAssets } from './outlook-build-budget.mjs';

const pages = ['nom-b-startup.html', 'nom-b-startup-review.html'];

export async function copyOutlookStartupBuild(source, dist) {
  const outlook = await readdir(join(source, 'outlook'));
  assert.deepEqual(outlook.sort(), ['assets', ...pages].sort());
  const assets = await readdir(join(source, 'outlook', 'assets'), { withFileTypes: true });
  assert.ok(assets.length && assets.every(asset => asset.isFile() && /^[\w.-]+\.(?:m?js|css)$/.test(asset.name)));
  const resourceNames = new Set(assets.map(asset => asset.name));
  for (const page of pages) {
    const html = await readFile(join(source, 'outlook', page), 'utf8');
    const script = html.match(/<script type="module"[^>]*src="\/outlook\/assets\/([^"]+)"[^>]*>/);
    assert.ok(script && resourceNames.has(script[1]), 'Missing isolated startup script: ' + page);
  }
  const javaScript = assets.filter(asset => /\.m?js$/.test(asset.name));
  checkOutlookAssets(await Promise.all(javaScript.map(async ({ name }) => {
    const bytes = await readFile(join(source, 'outlook', 'assets', name));
    return { name, bytes: bytes.length, gzip: gzipSync(bytes).length };
  })));
  const files = [...pages, ...assets.map(asset => join('assets', asset.name))];
  for (const file of files) {
    const original = join(source, 'outlook', file);
    const target = join(dist, 'outlook', file);
    try {
      await copyFile(original, target, constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      assert.ok((await readFile(original)).equals(await readFile(target)), 'Conflicting Outlook asset: ' + file);
    }
  }
}
