import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { requireCondition } from './contract.mjs';

const reviewed = JSON.parse(readFileSync(new URL('../../../config/proforma-pdf-devee-source.json', import.meta.url), 'utf8'));
const packageXml = new URL('../../../manifest/proforma-pdf-devee-adoption.xml', import.meta.url);
const metadataRoot = 'force-app/main/default/';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const tracked = Object.keys(reviewed.sourceSha256).map(path => metadataRoot + path);

function readGit(cwd, args) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
  });
}

export function verifyProformaPdfDeveeSource({ cwd, candidate, git = args => readGit(cwd, args), manifestBytes = readFileSync(packageXml) }) {
  requireCondition(candidate === reviewed.candidate, 'PROFORMA_PDF_SOURCE_CANDIDATE_MISMATCH');
  requireCondition(sha256(manifestBytes) === reviewed.manifestSha256, 'PROFORMA_PDF_SOURCE_MANIFEST_MISMATCH');
  const ref = args => git(args).toString('utf8').trim();
  requireCondition(ref(['rev-list', '--parents', '-n', '1', candidate]) === candidate + ' ' + reviewed.predecessor,
    'PROFORMA_PDF_SOURCE_BASELINE_MISMATCH');
  for (const revision of [candidate, reviewed.originalSource]) {
    requireCondition(ref(['rev-parse', revision + ':' + metadataRoot.slice(0, -1)]) === reviewed.salesforceTree,
      'PROFORMA_PDF_SOURCE_TREE_MISMATCH');
  }
  const changed = ref(['diff', '--name-only', '--no-renames', reviewed.predecessor, candidate, '--']).split('\n');
  requireCondition(changed.length > 0 && changed.every(path => tracked.includes(path)), 'PROFORMA_PDF_SOURCE_SCOPE_MISMATCH');
  for (const [path, expected] of Object.entries(reviewed.sourceSha256)) {
    const source = git(['show', candidate + ':' + metadataRoot + path]);
    requireCondition(sha256(source) === expected, 'PROFORMA_PDF_SOURCE_FILE_MISMATCH');
  }
  return {
    candidate,
    predecessor: reviewed.predecessor,
    originalSource: reviewed.originalSource,
    salesforceTree: reviewed.salesforceTree,
    manifestSha256: reviewed.manifestSha256,
    sourceFileCount: tracked.length,
  };
}
