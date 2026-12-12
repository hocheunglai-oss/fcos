import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { candidateSha } from './proforma-pdf-promotion-source.mjs';
import { inventoryPinDigest, inventoryPins } from './proforma-pdf-inventory.mjs';
import { fixtureComponents, fixtureSourceDigest } from './proforma-pdf-qat-fixture-source.mjs';

const fixtureFiles = fixtureComponents.flatMap(component => component.files);
export const correctedProductionPreimage = '81134639489e4c9ee6facc4c39a93d9f7e4ca415301c26344f7c2c9db142d342';
const rootPath = 'force-app/main/default/';
export const fixtureInventoryTargetDigest = (stage, phase) =>
  digest({ stage, phase, fixtureSourceDigest, inventoryPinDigest });

// Only line endings and a missing final newline are ignored for Apex; XML also
// permits indentation between tags and whitespace surrounding the document.
function normalized(file, bytes) {
  let text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n/g, '\n');
  check(!text.includes('\r'), 'PROFORMA_PDF_FIXTURE_INVALID_TEXT');
  if (file.endsWith('.xml')) return text.trim().replace(/>\s+</g, '><');
  return text.replace(/\n?$/u, '\n');
}

export function assertProformaPdfFixtureInventory({ stage, phase, files, messages, beforeFiles, afterFiles }) {
  check(['devee', 'qat', 'production'].includes(stage) && ['before', 'after'].includes(phase), 'PROFORMA_PDF_FIXTURE_SCOPE_CHANGED');
  // The retrieve returns Metadata API paths, including .permissionset rather
  // than the source-format .permissionset-meta.xml.
  if (stage === 'production' && phase === 'before') {
    const expectedMessages = [{ fileName: 'unpackaged/package.xml',
      problem: "Entity of type 'ApexPage' named '" + inventoryPins.qatMissingApexPage + "' cannot be found" }];
    check(digest(messages) === digest(expectedMessages)
      && digest(Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, digest(bytes)]))) === correctedProductionPreimage,
    'PROFORMA_PDF_FIXTURE_INVENTORY_CHANGED');
    return correctedProductionPreimage;
  }
  const pins = phase === 'before' ? inventoryPins.qatPreimage : inventoryPins.deveePostimage;
  const expectedPaths = stage === 'devee' ? fixtureFiles : [...new Set([...Object.keys(pins), ...fixtureFiles])];
  const expectedMessages = stage === 'qat' && phase === 'before' ? [{ fileName: 'unpackaged/package.xml',
    problem: "Entity of type 'ApexPage' named '" + inventoryPins.qatMissingApexPage + "' cannot be found" }] : [];
  check(digest(messages) === digest(expectedMessages) && digest(Object.keys(files).sort()) === digest([...expectedPaths].sort()),
    'PROFORMA_PDF_FIXTURE_INVENTORY_CHANGED');
  for (const file of expectedPaths) {
    if (fixtureFiles.includes(file)) {
      // The existing QAT helper is a known different preimage, pinned raw.
      if (stage === 'qat' && phase === 'before' && file.startsWith('classes/FcosBuyerInvoiceForeignV2Fixtures.')) {
        check(digest(files[file]) === inventoryPins.qatPreimage[file], 'PROFORMA_PDF_FIXTURE_INVENTORY_CHANGED');
      } else {
        const expected = (phase === 'before' ? beforeFiles : afterFiles)[file];
        check(expected && normalized(file, files[file]) === normalized(file, expected), 'PROFORMA_PDF_FIXTURE_INVENTORY_CHANGED');
      }
    } else {
      check(pins[file] && digest(files[file]) === pins[file], 'PROFORMA_PDF_FIXTURE_INVENTORY_CHANGED');
    }
  }
  return fixtureInventoryTargetDigest(stage, phase);
}

function filesBelow(root, dir = root) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    check(entry.isFile() || entry.isDirectory(), 'PROFORMA_PDF_FIXTURE_INVALID_PATH');
    return entry.isDirectory() ? filesBelow(root, path) : [relative(root, path)];
  });
}

export function readProformaPdfFixtureInventory({ directory, source, environment, auth, stage, phase, cwd }) {
  const pinned = fcosSalesforceEnvironment(stage);
  check(['devee', 'qat', 'production'].includes(stage) && environment.key === pinned.key && environment.isSandbox === pinned.isSandbox
    && environment.orgId === pinned.orgId && environment.username === pinned.username && environment.alias === pinned.alias,
  'PROFORMA_PDF_FIXTURE_SCOPE_CHANGED');
  const plan = source.plans[stage === 'production' ? 'qat' : stage];
  const beforeFiles = Object.fromEntries(fixtureFiles.map(file => [file, execFileSync('git',
    ['show', candidateSha + ':' + rootPath + file], { cwd, maxBuffer: 8 << 20 })]));
  const afterFiles = Object.fromEntries(fixtureFiles.map(file => [file, readFileSync(join(source.mirrorRoot, file))]));
  const target = mkdtempSync(join(directory, 'metadata-'));
  try {
    cpSync(join(plan.cwd, 'sfdx-project.json'), join(target, 'sfdx-project.json'));
    cpSync(join(plan.cwd, 'package.xml'), join(target, 'package.xml'));
    mkdirSync(join(target, 'force-app'));
    const reply = JSON.parse(execFileSync('sf', ['project', 'retrieve', 'start', '--target-org', environment.alias,
      '--manifest', 'package.xml', '--target-metadata-dir', 'native', '--unzip', '--wait', '5', '--json'],
    { cwd: target, env: auth, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 330_000, maxBuffer: 8 << 20 }));
    const result = reply.result;
    check(reply.status === 0 && result?.done === true && result.success === true && result.status === 'Succeeded'
      && /^09S[A-Za-z0-9]{15}$/u.test(result.id), 'PROFORMA_PDF_FIXTURE_RETRIEVAL_FAILED');
    const nativeRoot = join(target, 'native');
    const all = filesBelow(nativeRoot);
    const manifests = all.filter(file => basename(file) === 'package.xml');
    check(manifests.length === 1, 'PROFORMA_PDF_FIXTURE_MANIFEST_CHANGED');
    const prefix = manifests[0].slice(0, -'package.xml'.length);
    const files = {};
    for (const file of all) {
      if (file === manifests[0] || file === 'unpackaged.zip') continue;
      check(file.startsWith(prefix), 'PROFORMA_PDF_FIXTURE_UNEXPECTED_RESOURCE');
      files[file.slice(prefix.length)] = readFileSync(join(nativeRoot, file));
    }
    return { retrieveJob: result.id, inventoryDigest: assertProformaPdfFixtureInventory({ stage, phase, files,
      messages: result.messages || [], beforeFiles, afterFiles }) };
  } finally { rmSync(target, { recursive: true, force: true }); }
}
