#!/usr/bin/env node
// Credential-free, isolated Vercel Build Output API artifact. Never deploys.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dependencies = join(root, 'scripts/outlook-devee-worker');
const destination = process.argv[2];
const reviewer = process.argv[3];
assert((process.argv.length === 3 || process.argv.length === 4) && destination && isAbsolute(destination)
  && (!reviewer || isAbsolute(reviewer)), 'Provide an absolute new artifact directory and optional verified reviewer output');
const artifact = resolve(destination);
assert(artifact !== root && !root.startsWith(artifact + sep), 'Artifact cannot contain the source checkout');
const entry = join(root, 'scripts/lib/rapid-release/outlook-devee-hosted-worker.mjs');
const output = join(artifact, '.vercel/output');
const func = join(output, 'functions/api/outlook/nom-b-devee-rehearsal.func');
const identityFunc = join(output, 'functions/api/outlook/nom-b-startup-identity.func');
const hash = data => createHash('sha256').update(data).digest('hex');
const json = async (path, value) => writeFile(path, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
const filesUnder = async dir => {
  const result = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) result.push(...await filesUnder(path));
    else { assert(e.isFile(), 'Artifact may contain only regular files'); result.push(path); }
  }
  return result;
};
// The exclusive mkdir prevents replacing an existing artifact or following a pre-existing target.
await mkdir(artifact, { mode: 0o700 });
await mkdir(func, { recursive: true, mode: 0o700 });
await json(join(artifact, '.vercel/project.json'), {
  projectId: 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr', orgId: 'team_MbKDazzCrou3eKTuausPv4X2',
  projectName: 'fcos-outlook-startup-pilot'
});
await json(join(output, 'config.json'), { version: 3, routes: [
  { handle: 'filesystem' }, { src: '^/.*$', status: 404 }
] });
await json(join(func, '.vc-config.json'), { runtime: 'nodejs24.x', handler: 'index.cjs', launcherType: 'Nodejs' });
const result = await build({
  absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', target: 'node24',
  legalComments: 'none', metafile: true, write: false,
  stdin: { resolveDir: dependencies, sourcefile: 'outlook-devee-vercel-adapter.mjs', contents: `
    import { get, put } from '@vercel/blob';
    import { runOutlookDeveeHostedWorker } from ${JSON.stringify(entry)};
    import { Readable } from 'node:stream';
    async function handler(req, res) {
      try {
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (Array.isArray(value)) for (const item of value) headers.append(key, item);
          else if (value !== undefined) headers.set(key, value);
        }
        const method = req.method || 'GET';
        const url = new URL(req.url, 'https://' + (headers.get('host') || 'invalid'));
        const init = { method, headers };
        if (method !== 'GET' && method !== 'HEAD') { init.body = Readable.toWeb(req); init.duplex = 'half'; }
        const response = await runOutlookDeveeHostedWorker(new Request(url, init), { env: process.env, getBlob: get, putBlob: put });
        if (!(response instanceof Response)) throw new Error('Invalid worker response');
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        if (!response.body) return res.end();
        Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
      } catch { if (!res.headersSent) { res.statusCode = 500; res.setHeader('cache-control', 'no-store'); res.end(); } else res.destroy(); }
    }
    export default handler;
  ` }
});
const adapterPath = relative(root, join(dependencies, 'outlook-devee-vercel-adapter.mjs')).split(sep).join('/');
const inputs = Object.keys(result.metafile.inputs).filter(path => path !== adapterPath).sort();
assert(inputs.length > 0, 'No source inputs');
const source = [];
for (const input of inputs) {
  const path = resolve(root, input);
  const rel = relative(root, path);
  assert(!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel), 'Source input outside checkout');
  assert(!/(^|[\\/])\.env(?:[.\\/]|$)|\.(?:pdf|pem|key|p12|pfx)$/i.test(rel), 'Sensitive file cannot be bundled');
  source.push([rel.split(sep).join('/'), hash(await readFile(path))]);
}
for (const name of ['package.json', 'package-lock.json', 'scripts/build-outlook-devee-worker.mjs',
  'scripts/outlook-devee-worker/package.json', 'scripts/outlook-devee-worker/package-lock.json']) {
  source.push([name, hash(await readFile(join(root, name)))]);
}
source.sort((a, b) => a[0].localeCompare(b[0], 'en'));
const sourceDigest = hash(JSON.stringify(source));
assert.equal(result.outputFiles.length, 1, 'Expected one bundle');
await writeFile(join(func, 'worker.cjs'), result.outputFiles[0].contents, { flag: 'wx', mode: 0o600 });
const bootstrap = "module.exports = require('./worker.cjs').default;\n";
await writeFile(join(func, 'index.cjs'), bootstrap, { flag: 'wx', mode: 0o600 });
await mkdir(identityFunc, { recursive: true, mode: 0o700 });
await json(join(identityFunc, '.vc-config.json'), { runtime: 'nodejs24.x', handler: 'index.cjs', launcherType: 'Nodejs' });
await writeFile(join(identityFunc, 'worker.cjs'), result.outputFiles[0].contents, { flag: 'wx', mode: 0o600 });
await writeFile(join(identityFunc, 'index.cjs'), bootstrap, { flag: 'wx', mode: 0o600 });
if (reviewer) {
  const files = (await filesUnder(reviewer)).sort();
  const manifest = [];
  for (const path of files) manifest.push([relative(reviewer, path).split(sep).join('/'), hash(await readFile(path))]);
  assert.equal(hash(JSON.stringify(manifest)), '6d40a10beef0ec40887f6b0e5f349bb46e4cb0871e10993a9dc605d276316866',
    'Reviewed Outlook artifact digest mismatch');
  for (const [name, expected] of manifest) {
    if (!name.startsWith('static/outlook/')) continue;
    assert(/^static\/outlook\/(?:assets\/)?[A-Za-z0-9._-]+\.(?:m?js|css|html)$/u.test(name));
    const data = await readFile(join(reviewer, name));
    assert.equal(hash(data), expected);
    const path = join(output, name);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, data, { flag: 'wx', mode: 0o600 });
  }
}
// Detect concurrent edits to any bundled input while producing the output.
for (const [name, digest] of source) assert.equal(hash(await readFile(join(root, name))), digest, `Source changed during build: ${name}`);
const artifactFiles = [];
for (const path of (await filesUnder(output)).sort()) artifactFiles.push([relative(output, path).split(sep).join('/'), hash(await readFile(path))]);
const artifactDigest = hash(JSON.stringify(artifactFiles));
await json(join(artifact, 'build-receipt.json'), { sourceDigest, artifactDigest, sources: source, artifactFiles,
  projectId: 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr', teamId: 'team_MbKDazzCrou3eKTuausPv4X2', runtime: 'nodejs24.x' });
console.log(JSON.stringify({ artifact, sourceDigest, artifactDigest }));
