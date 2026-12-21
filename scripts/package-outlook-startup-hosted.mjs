import assert from 'node:assert/strict';
import { access, copyFile, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { hostedPilotProject } from './lib/outlook-startup-identity.mjs';
import { startupContentSecurityPolicy } from './lib/outlook-startup-policy.mjs';

const [source, destination, ...extra] = process.argv.slice(2);
assert.ok(source && destination && extra.length === 0, 'Pass the standalone build and an empty packaging directory.');
const root = resolve(destination);
const sourceRoot = resolve(source);
assert.deepEqual(await readdir(root), [], 'Packaging directory must be empty.');
const bundle = join(sourceRoot, 'outlook');
const entries = (await readdir(bundle, { withFileTypes: true })).map(entry => entry.name).sort();
assert.deepEqual(entries, ['assets', 'nom-b-startup-review.html', 'nom-b-startup.html']);
const assets = await readdir(join(bundle, 'assets'), { withFileTypes: true });
assert.ok(assets.length && assets.every(entry => entry.isFile() && /^[\w.-]+\.(?:m?js|css)$/.test(entry.name)));

const vercel = join(root, '.vercel');
const output = join(vercel, 'output');
const staticRoot = join(output, 'static');
const endpoint = join(output, 'functions/api/outlook/nom-b-startup-identity.func');
await mkdir(staticRoot, { recursive: true });
await mkdir(endpoint, { recursive: true });
await cp(bundle, join(staticRoot, 'outlook'), { recursive: true, errorOnExist: true });
await copyFile(new URL('../public/favicon.svg', import.meta.url), join(staticRoot, 'favicon.svg'));
await build({
  entryPoints: [new URL('./lib/outlook-startup-hosted.mjs', import.meta.url).pathname],
  bundle: true, platform: 'node', target: 'node24', format: 'cjs',
  outfile: join(endpoint, 'index.cjs'),
  footer: { js: 'module.exports = module.exports.default;' },
});

const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
await writeJson(join(endpoint, '.vc-config.json'), { runtime: 'nodejs24.x', handler: 'index.cjs', launcherType: 'Nodejs' });
await writeJson(join(vercel, 'project.json'), { projectId: hostedPilotProject.id, orgId: hostedPilotProject.teamId, projectName: 'fcos-outlook-startup-pilot' });
const headers = {
  'cache-control': 'no-store', 'content-security-policy': startupContentSecurityPolicy,
  'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
};
await writeJson(join(output, 'config.json'), { version: 3, routes: [
  { src: '^/outlook/nom-b-startup(?:-review)?\\.html$', headers, continue: true },
  { handle: 'filesystem' },
  { src: '^/.*$', status: 404 },
] });
await access(join(endpoint, 'index.cjs'));
const fn = await readFile(join(endpoint, 'index.cjs'), 'utf8');
assert.ok(!/\/api\/outlook\/nomination-filing|supabase\.co|salesforce\.com/.test(fn), 'Unexpected application routes in pilot verifier.');
