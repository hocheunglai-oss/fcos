import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { expectedManifest, sourceInventory } from '../scripts/sync-salesforce-shared-repository.mjs';

const publication = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce').publication;
const moduleUrl = new URL('../scripts/sync-salesforce-shared-repository.mjs', import.meta.url).href;

function useFixture(run) {
  const directory = mkdtempSync(path.join(tmpdir(), 'fcos-mirror-depth-one-test-'));
  try {
    const source = path.join(directory, 'source');
    const repo = path.join(directory, 'repo');
    const stateFile = path.join(directory, 'state.json');
    const log = path.join(directory, 'commands.jsonl');
    const git = args => {
      const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    mkdirSync(source);
    mkdirSync(path.join(repo, publication.targetRoot), { recursive: true });
    git(['init', '-b', publication.activeBranch]);
    git(['config', 'user.name', 'Fixture Author']);
    git(['config', 'user.email', 'fixture@example.invalid']);
    const sourceFile = path.join(source, 'Owned.cls');
    const mirroredFile = path.join(repo, publication.targetRoot, 'Owned.cls');
    const owned = 'public class Owned {}\n';
    writeFileSync(sourceFile, owned);
    writeFileSync(mirroredFile, owned);
    writeFileSync(path.join(repo, publication.manifestPath), JSON.stringify(expectedManifest(sourceInventory(source))));
    git(['add', '.']);
    git(['commit', '-m', 'Exact owned files']);
    const original = git(['rev-parse', 'HEAD']);
    writeFileSync(mirroredFile, 'public class Drift {}\n');
    git(['commit', '-am', 'Incorrect mirror bytes']);
    const moved = git(['rev-parse', 'HEAD']);
    git(['update-ref', `refs/heads/${publication.activeBranch}`, original]);

    const draft = { number: 9, state: 'OPEN', isDraft: true, headRefName: publication.activeBranch,
      headRefOid: original, baseRefName: publication.defaultBranch, headRepository: publication.repository };
    const account = { id: publication.requiredAccountId, login: publication.requiredAccount };
    const repository = { id: publication.repositoryId, full_name: publication.repository,
      default_branch: publication.defaultBranch, permissions: { pull: true, push: true } };
    const state = { draft, liveRef: original, attribution: account, repository };
    writeFileSync(stateFile, JSON.stringify(state));
    const gh = path.join(directory, 'gh');
    writeFileSync(gh, `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { repository, draft, liveRef, attribution } = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const account = ${JSON.stringify(account)};
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (args[0] === 'repo' && args[1] === 'clone') {
  const copy = spawnSync('git', ['clone', ...args.slice(5), ${JSON.stringify(pathToFileURL(repo).href)}, args[3]], { stdio: 'inherit' });
  process.exit(copy.status ?? 1);
}
let result;
switch (args.slice(0, 2).join(' ')) {
  case 'api user': result = account; break;
  case 'api repos/${publication.repository}': result = repository; break;
  case 'api user/installations': result = { total_count: 1, installations: [{ id: 42, suspended_at: null,
    repository_selection: 'selected', account: { login: ${JSON.stringify(publication.repository.split('/')[0])} },
    permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' } }] }; break;
  case 'api user/installations/42/repositories': result = { total_count: 1,
    repositories: [{ id: repository.id, full_name: repository.full_name }] }; break;
  case 'pr list': result = [draft]; break;
  case 'pr view': result = draft; break;
  case 'api repos/${publication.repository}/git/ref/${encodeURIComponent(`heads/${publication.activeBranch}`)}':
    result = { ref: 'refs/heads/' + draft.headRefName, object: { sha: liveRef } }; break;
  default:
    if (!args[1]?.startsWith('repos/${publication.repository}/commits/')) process.exit(2);
    result = { sha: args[1].split('/').at(-1), author: attribution, committer: attribution };
}
console.log(JSON.stringify(result));`, { mode: 0o700 });

    const script = `
      import assert from 'node:assert/strict';
      import { spawnSync } from 'node:child_process';
      import { appendFileSync, writeFileSync } from 'node:fs';
      import { executeSharedMirror, assertSharedMirrorHead } from ${JSON.stringify(moduleUrl)};
      const fixture = ${JSON.stringify({ draft, state, stateFile, sourceFile, repo, original, moved })};
      const expectedHead = { pullRequest: fixture.draft.number, commit: fixture.original };
      const setState = change => writeFileSync(fixture.stateFile, JSON.stringify({ ...fixture.state, ...change }));
      const check = (deploymentJobId = 'DEVEE-original', expected = expectedHead) => executeSharedMirror({
        mode: 'check', metadataRoot: ${JSON.stringify(source)}, expectedHead: expected,
        proofResolver: inventory => ({ releaseMode: 'reviewed', sourceTreeHash: inventory.sourceTreeHash, deploymentJobId }),
      });
      ${run}
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, PATH: directory + path.delimiter + process.env.PATH,
        GITHUB_ACTIONS: 'true', FCOS_RAPID_SALESFORCE_MIRROR_TOKEN: 'ghu_fixture_only' },
      encoding: 'utf8', timeout: 20_000,
    });
    assert.equal(child.status, 0, child.stderr);
    return readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('mirror byte proof is reused only for the exact draft, source and DEVEE deployment in this process', () => {
  const calls = useFixture(`
    assert.equal(check().commit, fixture.original);
    assert.equal(check().commit, fixture.original);
    assert.equal(check('DEVEE-successor').commit, fixture.original);
    assert.equal(assertSharedMirrorHead(expectedHead).headRefOid, fixture.original);
    setState({ draft: { ...fixture.draft, number: 10 } });
    assert.equal(check('DEVEE-original', { ...expectedHead, pullRequest: 10 }).pullRequest.number, 10);
    appendFileSync(fixture.sourceFile, 'changed');
    assert.throws(() => check('DEVEE-original', { ...expectedHead, pullRequest: 10 }), /manifest does not match/);
  `);
  const clones = calls.filter(([command]) => command === 'repo');
  assert.equal(clones.length, 4);
  for (const clone of clones) {
    assert.deepEqual(clone.slice(4), ['--', '--branch', publication.activeBranch,
      '--single-branch', '--depth', '1', '--no-tags', '--no-checkout']);
  }
  for (const [command, argument] of [
    ['api', 'user'], ['api', `repos/${publication.repository}`], ['api', 'user/installations'], ['pr', 'list'],
  ]) {
    assert.equal(calls.filter(([entry, field]) => entry === command && field === argument).length, 6);
  }
  assert.equal(calls.filter(([command, argument]) => command === 'pr' && argument === 'view').length, 5);
  assert.equal(calls.filter(([, argument]) => argument?.includes('/git/ref/')).length, 5);
  assert.equal(calls.filter(([, argument]) => argument?.includes('/commits/')).length, 5);
});

test('a cached mirror proof and the fast deployment guard fail closed on mutable GitHub evidence', () => {
  const calls = useFixture(`
    check();
    for (const [change, error] of [
      [{ repository: { ...fixture.state.repository, permissions: { pull: true, push: false } } }, /permission mismatch/],
      [{ draft: { ...fixture.draft, isDraft: false } }, /must be open, draft/],
      [{ attribution: { login: 'different', id: 123 } }, /attribution does not match/],
      [{ liveRef: fixture.moved }, /branch changed/],
      [{ draft: { ...fixture.draft, headRefOid: fixture.moved }, liveRef: fixture.moved }, /previously verified publication/],
    ]) {
      setState(change);
      assert.throws(() => check(), error);
      assert.throws(() => assertSharedMirrorHead(expectedHead), error);
    }
  `);
  assert.equal(calls.filter(([command]) => command === 'repo').length, 1);
});

test('a shallow clone rejects a branch race and never caches a failed complete byte comparison', () => {
  const calls = useFixture(`
    const result = spawnSync('git', ['update-ref', 'refs/heads/' + fixture.draft.headRefName, fixture.moved],
      { cwd: fixture.repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.throws(() => check(), /branch changed/);
    setState({ draft: { ...fixture.draft, headRefOid: fixture.moved }, liveRef: fixture.moved });
    const moved = { ...expectedHead, commit: fixture.moved };
    assert.throws(() => check('DEVEE-original', moved), /differs from FCOS in 1 owned file/);
    assert.throws(() => check('DEVEE-original', moved), /differs from FCOS in 1 owned file/);
  `);
  assert.equal(calls.filter(([command]) => command === 'repo').length, 3);
});
