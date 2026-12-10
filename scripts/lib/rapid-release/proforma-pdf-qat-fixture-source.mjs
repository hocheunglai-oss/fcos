import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { candidateSha as original, components as originalComponents } from './proforma-pdf-promotion-source.mjs';
import { readReviewedInventory } from '../salesforce-reviewed-release.mjs';

export const fixtureCandidate = '5461531ce50ca7d9cee22fa5049f9c13c6f83fda';
const fixtureTree = '717e7126a60a564ca0d0d033925ac44bf7743343';
const sourceRoot = 'force-app/main/default';
const inputs = new URL('../../../config/proforma-pdf-qat-recovery/', import.meta.url);
const inputHashes = {
  'fixtures.commit': '03fb95cb493001f3e29e9134c906925ad74be1ecb6446286ddc9b68635a3d06e',
  'fixtures.patch': 'd587df418a3b40a093b91aa35e6c5d83ba043e06e588f279ae5292cd94f2911a',
};
const fixtureNames = ['FcosBuyerInvoiceForeignV2Fixtures', 'FcosTradeProformaServiceTest', 'InvoiceControllerTest', 'InvoiceReplacementTest'];
const fixturePaths = fixtureNames.map(name => 'classes/' + name + '.cls');
export const fixtureComponents = fixtureNames.map(name => ({
  id: 'ApexClass:' + name, files: ['classes/' + name + '.cls', 'classes/' + name + '.cls-meta.xml'],
}));
export const correctedComponents = [...originalComponents, ...fixtureComponents.slice(1)];
export const fixtureSourceDigest = digest({ original, fixtureCandidate, fixtureTree, inputHashes, fixtureComponents });

function materializeFixtureBytes(cwd) {
  const files = Object.fromEntries(Object.entries(inputHashes).map(([name, hash]) => {
    const bytes = readFileSync(new URL(name, inputs));
    check(digest(bytes) === hash, 'PROFORMA_PDF_QAT_FIXTURE_INPUT_CHANGED');
    return [name, bytes];
  }));
  const temp = mkdtempSync(join(tmpdir(), 'fcos-pdf-qat-fixture-index-'));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, GIT_INDEX_FILE: join(temp, 'index'), GIT_NO_REPLACE_OBJECTS: '1' };
  const git = (args, input) => execFileSync('git', args, { cwd, env, input, maxBuffer: 8 << 20,
    stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    check(git(['rev-parse', original + '^{commit}']).toString().trim() === original, 'PROFORMA_PDF_QAT_FIXTURE_BASE_CHANGED');
    git(['read-tree', original]);
    git(['apply', '--cached', '--unidiff-zero', '--whitespace=error', '-'], files['fixtures.patch']);
    check(git(['write-tree']).toString().trim() === fixtureTree
      && git(['hash-object', '-t', 'commit', '--stdin'], files['fixtures.commit']).toString().trim() === fixtureCandidate,
    'PROFORMA_PDF_QAT_FIXTURE_COMMIT_CHANGED');
    const changed = git(['diff', '--cached', '--name-only', original]).toString().trim().split('\n');
    check(changed.length === fixturePaths.length && fixturePaths.every(file => changed.includes(sourceRoot + '/' + file)),
      'PROFORMA_PDF_QAT_FIXTURE_RUNTIME_SOURCE_CHANGED');
    return new Map(fixturePaths.map(file => {
      const bytes = git(['show', ':' + sourceRoot + '/' + file]);
      check(!bytes.includes(13) && /^@isTest\s+/iu.test(bytes.toString('utf8')), 'PROFORMA_PDF_QAT_FIXTURE_RUNTIME_SOURCE_CHANGED');
      return [file, bytes];
    }));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function manifest(components) {
  const types = Map.groupBy(components.map(item => item.id.split(':')), ([type]) => type);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<Package xmlns="http://soap.sforce.com/2006/04/metadata">',
    ...[...types].flatMap(([type, ids]) => ['    <types>', ...ids.map(([, member]) => '        <members>' + member + '</members>'),
      '        <name>' + type + '</name>', '    </types>']),
    '    <version>67.0</version>', '</Package>', ''].join('\n');
}

export function prepareProformaPdfFixtureSource({ cwd, directory, originalSource }) {
  check(originalSource.candidateSha === original, 'PROFORMA_PDF_QAT_FIXTURE_BASE_CHANGED');
  const bytes = materializeFixtureBytes(cwd);
  const mirrorRoot = join(directory, 'mirror');
  mkdirSync(directory);
  cpSync(originalSource.postRoot, mirrorRoot, { recursive: true, errorOnExist: true });
  for (const [file, body] of bytes) writeFileSync(join(mirrorRoot, file), body);
  const plans = {};
  for (const [stage, components] of [['devee', fixtureComponents], ['qat', correctedComponents]]) {
    const project = join(directory, stage);
    const root = join(project, sourceRoot);
    const xml = manifest(components);
    for (const { files } of components) for (const file of files) {
      const target = join(root, file);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(mirrorRoot, file), target, { errorOnExist: true, force: false });
    }
    writeFileSync(join(project, 'package.xml'), xml, { flag: 'wx' });
    writeFileSync(join(project, 'sfdx-project.json'), readFileSync(join(originalSource.plan.cwd, 'sfdx-project.json')), { flag: 'wx' });
    plans[stage] = { cwd: project, manifestPath: 'package.xml', manifest: components.map(item => item.id),
      review: { components }, binding: { manifestSha256: digest(Buffer.from(xml)) },
      finalInventory: readReviewedInventory(root) };
  }
  return { mirrorRoot, plans, fixtureCandidate, fixtureSourceDigest };
}
