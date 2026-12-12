import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { digest, isSha, requireCondition as check } from './contract.mjs';
import { mirrorHead, nativeDrift } from './proforma-pdf-promotion-source.mjs';

const { publication } = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
const command = (program, args, cwd, env) => execFileSync(program, args, {
  cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000,
});

export function readMirrorInputs(directory, cwd, env) {
  const mirrorEnv = reviewedMirrorEnvironment(env);
  const repo = publication.repository;
  const tree = command('gh', ['api', 'repos/' + repo + '/git/trees/' + mirrorHead + '?recursive=1'], cwd, mirrorEnv);
  const mirrorTreeFile = join(directory, 'mirror-tree.json');
  writeFileSync(mirrorTreeFile, tree, { flag: 'wx' });
  const mirrorCwd = fetchReviewedMirrorCommit(directory, mirrorHead, mirrorEnv);
  return { mirrorTreeFile, mirrorCwd, mirrorEnv };
}

export function reviewedMirrorEnvironment(env) {
  return { PATH: env.PATH, HOME: env.HOME, GH_HOST: 'github.com', GH_TOKEN: env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
}

export function fetchReviewedMirrorCommit(directory, commit, mirrorEnv) {
  check(isSha(commit), 'PROFORMA_PDF_MIRROR_COMMIT_REQUIRED');
  const repo = publication.repository;
  const mirrorCwd = join(directory, 'mirror-' + commit);
  mkdirSync(mirrorCwd);
  command('git', ['init', '--quiet'], mirrorCwd, mirrorEnv);
  command('git', ['-c', 'credential.helper=', '-c', 'credential.https://github.com.helper=!gh auth git-credential',
    'fetch', '--quiet', '--depth=1', 'https://github.com/' + repo + '.git', commit], mirrorCwd, mirrorEnv);
  check(command('git', ['rev-parse', 'FETCH_HEAD'], mirrorCwd, mirrorEnv).trim() === commit,
    'PROFORMA_PDF_IMMUTABLE_MIRROR_FETCH_CHANGED');
  return mirrorCwd;
}

export function applyVerifiedMirrorOnlySource({ directory, mirrorEnv, approvedMirror, metadataRoot }) {
  const cwd = fetchReviewedMirrorCommit(directory, approvedMirror, mirrorEnv);
  for (const [path, expected] of Object.entries(nativeDrift)) {
    const bytes = Buffer.from(command('git', ['show', 'FETCH_HEAD:' + publication.targetRoot + '/' + path], cwd, mirrorEnv));
    check(digest(bytes) === expected, 'PROFORMA_PDF_MIRROR_ONLY_SOURCE_CHANGED');
    writeFileSync(join(metadataRoot, path), bytes);
  }
}
