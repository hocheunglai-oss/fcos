#!/usr/bin/env node
// Build a single Vercel Function without linking or deploying a project.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { nomBProbePath } from './lib/rapid-release/outlook-nom-b-isolated-jwt-host.mjs';

const [destination, mode, ...extra] = process.argv.slice(2);
assert(destination && isAbsolute(destination) && [undefined, '--rollback', '--devee-rollback'].includes(mode) && extra.length === 0,
  'Provide one new absolute artifact directory and an optional --rollback or --devee-rollback');
const rollbackArtifactEnvironment = mode === '--devee-rollback' ? 'devee' : mode === '--rollback' ? 'production' : null;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const artifact = resolve(destination);
assert(artifact !== root && !artifact.startsWith(root + sep) && !root.startsWith(artifact + sep),
  'Artifact must be outside the source checkout');
const dependencies = join(root, 'scripts/outlook-devee-worker');
const adapter = 'nom-b-isolated-vercel-adapter.mjs';
const host = join(root, 'scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-host.mjs');
const store = join(root, 'scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-store.mjs');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const output = join(artifact, '.vercel/output');
const worker = join(output, 'functions', nomBProbePath.slice(1) + '.func');
const json = value => JSON.stringify(value) + '\n';

const bundled = await build({
  absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', target: 'node24',
  legalComments: 'none', metafile: true, write: false,
  stdin: { resolveDir: dependencies, sourcefile: adapter, contents: `
    import { get, put } from '@vercel/blob';
    import { Readable } from 'node:stream';
    import { createIsolatedNomBJwtHost } from ${JSON.stringify(host)};
    import { createNomBProbeClaimStore, createNomBRollbackClaimStore } from ${JSON.stringify(store)};
    export default async function handler(req, res) {
      res.setHeader('cache-control', 'private, no-store');
      try {
        const env = process.env;
        const headers = new Headers(Object.entries(req.headers).filter(([,value]) => typeof value === 'string'));
        const deployment = env.VERCEL_DEPLOYMENT_ID;
        if (env.BLOB_STORE_ID !== env.FCOS_NOM_B_PROBE_PRIVATE_STORE_ID) throw Error('Private store binding mismatch');
        const config = { get, put, deployment, storeId: env.FCOS_NOM_B_PROBE_PRIVATE_STORE_ID,
          oidcToken: headers.get('x-vercel-oidc-token') };
        const claimStore = createNomBProbeClaimStore(config);
        const rollbackStore = env.FCOS_NOM_B_ROLLBACK_REVIEW_DIGEST === undefined ? undefined : createNomBRollbackClaimStore(config);
        const run = createIsolatedNomBJwtHost({ env, claimStore, rollbackStore, rollbackArtifactEnvironment: ${JSON.stringify(rollbackArtifactEnvironment)} });
        const url = new URL(req.url, 'https://' + env.VERCEL_URL);
        const init = { method: req.method, headers };
        if (req.method === 'POST') { init.body = Readable.toWeb(req); init.duplex = 'half'; }
        const reply = await run(new Request(url, init));
        res.statusCode = reply.status;
        reply.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(await reply.text());
      } catch {
        res.statusCode = 503;
        res.setHeader('content-type', 'application/json');
        res.end('{"code":"NOM_B_HOST_UNAVAILABLE"}');
      }
    }
  ` },
});
assert.equal(bundled.outputFiles.length, 1);
const adapterPath = relative(root, join(dependencies, adapter));
const names = new Set([...Object.keys(bundled.metafile.inputs).filter(path => path !== adapterPath),
  'package-lock.json', 'scripts/outlook-devee-worker/package-lock.json', 'scripts/build-outlook-nom-b-isolated-jwt.mjs']);
const sources = await Promise.all([...names].sort().map(async name => {
  const input = resolve(root, name);
  assert(input.startsWith(root + sep) && !/(^|\/)\.env(?:[./]|$)|\.(?:pdf|pem|key|p12|pfx)$/iu.test(name),
    'Private files cannot be bundled');
  return [name, hash(await readFile(input))];
}));

await mkdir(artifact, { mode: 0o700 });
await mkdir(worker, { recursive: true, mode: 0o700 });
const files = [
  ['config.json', Buffer.from(json({ version: 3, routes: [{ handle: 'filesystem' }, { src: '^/.*$', status: 404 }] }))],
  [relative(output, join(worker, '.vc-config.json')),
    Buffer.from(json({ runtime: 'nodejs24.x', handler: 'index.cjs', launcherType: 'Nodejs', maxDuration: 75 }))],
  [relative(output, join(worker, 'index.cjs')), Buffer.from("module.exports = require('./worker.cjs').default;\n")],
  [relative(output, join(worker, 'worker.cjs')), Buffer.from(bundled.outputFiles[0].contents)],
];
for (const [name, content] of files) {
  await writeFile(join(output, name), content, { flag: 'wx', mode: 0o600 });
}
for (const [name, expected] of sources) assert.equal(hash(await readFile(join(root, name))), expected, 'Source changed while building');
const artifactFiles = files.map(([name, bytes]) => [name, hash(bytes)]);
const purpose = rollbackArtifactEnvironment === 'devee' ? 'isolated-nom-b-jwt-devee-rollback'
  : rollbackArtifactEnvironment === 'production' ? 'isolated-nom-b-jwt-rollback' : 'isolated-nom-b-jwt-readback';
const receipt = { purpose, path: nomBProbePath, productionAlias: false,
  sourceDigest: hash(json(sources)), artifactDigest: hash(json(artifactFiles)), artifactFiles };
await writeFile(join(artifact, 'build-receipt.json'), json(receipt), { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify(receipt));
