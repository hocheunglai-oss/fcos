import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, requireCondition } from './contract.mjs';

const source = Object.freeze({
  parent: 'e377f61efdbf83a911d43748cb7ccea0d6762fd4',
  commit: '958a485315cc24d7f056462eac659ebb4825e06e',
  tree: 'ac10fe677447e4a53a61a26fbc4fb8d066bdfae9',
  salesforceTree: 'f9506504f209ad70e5747606e272e0e846a00dbb',
  patchDigest: '9e9514585e33fa7f5ef456684e80b82355b1453508149da26e70e14f85ddbe59',
  commitDigest: '66e7e368e6661481537e02244779e4edf171963f29a475b070a56df58f526c33',
});

const sourceDirectory = new URL('../../../config/stem-fixed-release/', import.meta.url);

export const stemFixedSourceIdentity = Object.freeze({
  sha: source.commit, tree: source.tree, salesforceTree: source.salesforceTree, parent: source.parent,
});


// Reproduce the exact, reviewed candidate as local Git objects. The temporary
// index isolates the replay from both the checkout and its ordinary index.
export function materializeStemFixedSource(directory, {
  patch = readFileSync(new URL('application.patch', sourceDirectory)),
  commit = readFileSync(new URL('application.commit', sourceDirectory)),
} = {}) {
  requireCondition(digest(patch) === source.patchDigest && digest(commit) === source.commitDigest,
    'STEM_FIXED_SOURCE_INPUT_CHANGED');
  const temporary = mkdtempSync(join(tmpdir(), 'fcos-stem-fixed-index-'));
  try {
    const env = {
      PATH: process.env.PATH, HOME: process.env.HOME, GIT_NO_REPLACE_OBJECTS: '1',
      GIT_INDEX_FILE: join(temporary, 'index'),
    };
    const git = (args, input) => execFileSync('git', args, {
      cwd: directory, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    requireCondition(git(['rev-parse', '--verify', source.parent + '^{commit}']) === source.parent,
      'STEM_FIXED_SOURCE_PARENT_REQUIRED');
    requireCondition(git(['hash-object', '-t', 'commit', '--stdin'], commit) === source.commit,
      'STEM_FIXED_SOURCE_COMMIT_CHANGED');
    git(['read-tree', source.parent]);
    git(['apply', '--cached', '--unidiff-zero', '--whitespace=error', '-'], patch);
    const tree = git(['write-tree']);
    requireCondition(tree === source.tree
      && git(['rev-parse', tree + ':force-app/main/default']) === source.salesforceTree,
    'STEM_FIXED_SOURCE_TREE_CHANGED');
    requireCondition(git(['hash-object', '-t', 'commit', '-w', '--stdin'], commit) === source.commit,
      'STEM_FIXED_SOURCE_COMMIT_CHANGED');
    return stemFixedSourceIdentity;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
