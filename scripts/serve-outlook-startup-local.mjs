import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:https';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { createOutlookStartupIdentity, pilotOrigin, startupIdentityPath } from './lib/outlook-startup-identity.mjs';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Pass the standalone Outlook startup build directory.');
const root = resolve(directory);
const expiresAt = Date.now() + 15 * 60_000;
const identity = createOutlookStartupIdentity({ env: process.env, expiresAt });
const trust = join(homedir(), 'Library/Application Support/FCOS/outlook-pilot-20261213');
const [cert, key, keyStat] = await Promise.all([
  readFile(join(trust, 'localhost.crt')), readFile(join(trust, 'pilot.key')), stat(join(trust, 'pilot.key')),
]);
const leaf = new X509Certificate(cert);
assert.equal(leaf.fingerprint256, '8F:E3:6D:37:BC:F4:B2:3C:83:8E:61:44:8E:6E:D8:5A:22:2C:05:AD:64:42:F2:DD:41:85:CD:61:01:7E:63:6D');
assert.ok(leaf.subjectAltName === 'DNS:localhost' && !leaf.ca && leaf.validToDate.getTime() > expiresAt);
assert.ok(keyStat.uid === process.getuid() && (keyStat.mode & 0o077) === 0);
const type = { '.html': 'text/html', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const files = new Map();
for (const filename of ['nom-b-startup.html', 'nom-b-startup-review.html']) {
  files.set('/outlook/' + filename, await readFile(join(root, 'outlook', filename)));
}
files.set('/favicon.svg', await readFile(new URL('../public/favicon.svg', import.meta.url)));
for (const entry of await readdir(join(root, 'outlook/assets'), { withFileTypes: true })) {
  assert.ok(entry.isFile() && /^[\w.-]+\.(?:m?js|css)$/.test(entry.name));
  const path = '/outlook/assets/' + entry.name;
  files.set(path, await readFile(join(root, path)));
}
const csp = [
  "default-src 'none'",
  "script-src 'self' https://appsforoffice.microsoft.com https://res.cdn.office.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-src 'self' https://login.microsoftonline.com",
  "connect-src 'self' https://login.microsoftonline.com https://appsforoffice.microsoft.com https://res.cdn.office.net",
  "frame-ancestors https://outlook.cloud.microsoft https://outlook.office.com https://outlook.office365.com",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function serve(req, res) {
  res.setHeader('content-security-policy', csp);
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
  if (req.headers.host !== 'localhost:9443') return res.writeHead(421).end();
  const path = new URL(req.url, pilotOrigin).pathname;
  if (path === startupIdentityPath) return void identity(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const bytes = files.get(path);
  if (!bytes) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': type[extname(path)] });
  return res.end(req.method === 'HEAD' ? undefined : bytes);
}

const servers = ['127.0.0.1', '::1'].map(host => {
  const server = createServer({ cert, key }, serve);
  server.listen({ host, port: 9443, ipv6Only: host === '::1' }, () => console.log('Outlook startup ready on ' + host));
  return server;
});
const stop = () => servers.forEach(server => { server.closeAllConnections(); server.close(); });
setTimeout(stop, expiresAt - Date.now()).unref();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
