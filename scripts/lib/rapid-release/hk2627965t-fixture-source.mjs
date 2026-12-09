import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { baseline, candidate as parent, files as lwcFiles, metadata, materializeProformaSource } from './hk2627965t-source.mjs';

export const fixtureCandidate = '1a8771fbfd56792894bb34a24d30fb21e4099651';
export const fixtureSourceHash = 'f93d93441e615cf367fe90fdb35377cd67b06c7b0397812ccfa707f16a0c2269';
export const fixtureValidationJob = '0AfHF000007NxUp0AK';
export const fixtureDeveeScope = ['ApexClass:FcosBuyerInvoiceValuationV2Test'];
export const fixtureQatScope = ['LightningComponentBundle:fcbInvoiceForm', ...fixtureDeveeScope];
const apexFiles = ['classes/FcosBuyerInvoiceValuationV2Test.cls', 'classes/FcosBuyerInvoiceValuationV2Test.cls-meta.xml'];
export const fixtureComponentFiles = Object.freeze({'LightningComponentBundle:fcbInvoiceForm': Object.freeze([...lwcFiles]), 'ApexClass:FcosBuyerInvoiceValuationV2Test': Object.freeze([...apexFiles])});
export const fixtureReadbackFiles = [...lwcFiles, ...apexFiles];
const packageXml = types => `<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n${types.map(([name, member]) => `    <types>\n        <members>${member}</members>\n        <name>${name}</name>\n    </types>\n`).join('')}    <version>67.0</version>\n</Package>\n`;
export const fixtureDeveeXml = packageXml([['ApexClass','FcosBuyerInvoiceValuationV2Test']]);
export const fixtureQatXml = packageXml([['ApexClass','FcosBuyerInvoiceValuationV2Test'], ['LightningComponentBundle','fcbInvoiceForm']]);
const data = new URL('../../../config/hk2627965t/', import.meta.url);
const materialized = new Set();

export function materializeFixtureSource(cwd) {
  if (materialized.has(cwd)) return fixtureCandidate;
  materializeProformaSource(cwd);
  const patch = Buffer.from(readFileSync(new URL('fixture.patch.b64', data), 'ascii').trim(), 'base64');
  const commit = readFileSync(new URL('fixture.commit', data));
  check(digest(patch) === '24bf641385b5444ed786215573b479f2354a226ea17685cc9f021b652a25ced5' &&
    digest(commit) === '11be60f129659525c831c709c3092812ecaac53c085ebc35595ec2336629ec82', 'FIXTURE_INPUT_CHANGED');
  const directory = mkdtempSync(join(tmpdir(), 'fcos-fixture-index-'));
  const git = (args, input, encoding = 'utf8') => execFileSync('git', args, {cwd, input, encoding, maxBuffer: 64 * 1024 * 1024,
    env: {PATH:process.env.PATH, HOME:process.env.HOME, GIT_INDEX_FILE: join(directory, 'index'), GIT_NO_REPLACE_OBJECTS: '1'}});
  try {
    git(['read-tree', parent]);
    git(['apply', '--cached', '--whitespace=error', '-'], patch);
    const tree = git(['write-tree']).trim();
    check(tree === 'bfd12ee18daab5532f90c9c46041fe6db4905033' &&
      git(['hash-object', '-t', 'commit', '--stdin'], commit).trim() === fixtureCandidate, 'FIXTURE_CANDIDATE_CHANGED');
    check(git(['hash-object', '-t', 'commit', '-w', '--stdin'], commit).trim() === fixtureCandidate, 'FIXTURE_CANDIDATE_CHANGED');
    check(git(['diff', '--name-only', parent, fixtureCandidate, '--']).trim() === `${metadata}/classes/FcosBuyerInvoiceValuationV2Test.cls`, 'FIXTURE_SCOPE_CHANGED');
    const paths = git(['ls-tree', '-r', '--name-only', fixtureCandidate, '--', metadata]).trim().split('\n').map(p => p.slice(metadata.length + 1)).sort();
    const hash = createHash('sha256');
    for (const path of paths) {
      const bytes = git(['show', `${fixtureCandidate}:${metadata}/${path}`], undefined, null);
      hash.update(path).update('\0').update(String(bytes.length)).update('\0').update(bytes).update('\0');
    }
    check(paths.length === 1226 && hash.digest('hex') === fixtureSourceHash, 'FIXTURE_SOURCE_TREE_CHANGED');
    materialized.add(cwd);
    return fixtureCandidate;
  } finally { rmSync(directory, {recursive:true, force:true}); }
}

// Native Salesforce source retrieval may convert CRLF to LF and add or omit one final newline.
const normalize = bytes => Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n').replace(/\n$/, '');
export async function verifyFixtureReadback({cwd, retrieve, revision = fixtureCandidate}) {
  check(typeof retrieve === 'function', 'FIXTURE_RETRIEVE_REQUIRED');
  check([fixtureCandidate, parent, baseline].includes(revision), 'FIXTURE_READBACK_REVISION_INVALID');
  materializeFixtureSource(cwd);
  const actual = await retrieve({components: [...fixtureQatScope], files: [...fixtureReadbackFiles]});
  check(actual && typeof actual === 'object', 'FIXTURE_READBACK_MISSING');
  for (const path of fixtureReadbackFiles) {
    check(typeof actual[path] === 'string' || Buffer.isBuffer(actual[path]) || actual[path] instanceof Uint8Array, 'FIXTURE_READBACK_MISSING');
    const expected = execFileSync('git', ['show', `${revision}:${metadata}/${path}`], {cwd, env:{PATH:process.env.PATH, HOME:process.env.HOME, GIT_NO_REPLACE_OBJECTS:'1'}});
    check(normalize(actual[path]) === normalize(expected), `FIXTURE_READBACK_MISMATCH:${path}`);
  }
  return {candidate: revision, components: [...fixtureQatScope], files: [...fixtureReadbackFiles]};
}
