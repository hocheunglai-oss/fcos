#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { githubConfigDirectory } from './fcos-connections.mjs';
import { canonical, digest, git, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { readActiveHandover } from './lib/rapid-release/handover-adapter.mjs';
import { inventoryFromFiles } from './lib/salesforce-reviewed-release.mjs';
import { contracts, held, owner, repository, repositoryId, stagePins, stageReceipt,
  verifyHeldContractsBoundary, verifyProtectedStageRun, verifyStageEvidence } from './lib/rapid-release/contracts-check-only-stage.mjs';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const publication = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce').publication;
const packageFiles = ['classes/ContractsFillingProcessingControllerTest.cls',
  'classes/ContractsFillingProcessingControllerTest.cls-meta.xml', 'package.xml'];

function readGitHub({ config, token } = {}) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1',
    ...(config ? { GH_CONFIG_DIR: config } : { GH_TOKEN: token }) };
  const read = args => JSON.parse(execFileSync('gh', ['api', ...args], {
    env, encoding: 'utf8', timeout: 60_000, maxBuffer: 24 << 20, stdio: ['ignore', 'pipe', 'ignore'],
  }));
  return { read: path => read([path]), readPages: path => read(['--paginate', '--slurp', path]),
    pages: path => read(['--paginate', '--slurp', path]).flat() };
}

function verifySubmission(cwd, folder) {
  const zip = join(folder, 'contracts-test-check-only.zip');
  check(digest(readFileSync(zip)) === contracts.zipSha256, 'CONTRACTS_CHECK_ONLY_ZIP_CHANGED');
  const unzip = args => execFileSync('unzip', args, { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 512 << 10, timeout: 5000 });
  const members = unzip(['-Z1', zip]).toString('utf8').trimEnd().split('\n').sort();
  check(digest(members) === digest(packageFiles), 'CONTRACTS_CHECK_ONLY_PACKAGE_SCOPE_CHANGED');
  const files = Object.fromEntries(packageFiles.map(path => [path, unzip(['-p', zip, path])]));
  check(inventoryFromFiles(files).sourceTreeHash === contracts.packageTreeSha256, 'CONTRACTS_CHECK_ONLY_PACKAGE_CHANGED');
  const sourceRoot = publication.sourceRoot;
  check(git(cwd, ['rev-parse', contracts.candidateSha + '^']) === held.candidateSha
    && git(cwd, ['diff', '--name-only', held.candidateSha, contracts.candidateSha, '--', sourceRoot]) === sourceRoot + '/' + packageFiles[0],
  'CONTRACTS_CHECK_ONLY_CANDIDATE_SCOPE_CHANGED');
  for (const path of packageFiles.slice(0, 2)) {
    const blob = execFileSync('git', ['show', contracts.candidateSha + ':' + sourceRoot + '/' + path],
      { cwd, timeout: 5000, maxBuffer: 512 << 10, stdio: ['ignore', 'pipe', 'ignore'] });
    check(blob.equals(files[path]), 'CONTRACTS_CHECK_ONLY_CANDIDATE_BYTES_CHANGED');
  }
  const attestations = Object.entries(stagePins).map(([stage, pin]) => {
    const triplet = ['intent', 'job', 'result'].map(kind => readJson(join(folder, stage + '-check-only-' + kind + '.private.json')));
    const [intent, ack, result] = triplet;
    check(triplet.every(entry => entry.stage === stage && entry.orgId === result.orgId && entry.checkOnly === true
      && entry.packageSha256 === contracts.zipSha256) && intent.sourceBaseline === held.candidateSha
      && ack.job === pin.jobId && result.job === pin.jobId && result.status === 'Succeeded' && result.installedClassUnchanged === true
      && result.testCount === 2 && result.failedTestCount === 0 && result.componentErrors === 0
      && digest(result.tests) === digest(contracts.methods) && digest(result.components) === digest([contracts.component])
      && Date.parse(intent.submittedAt) <= Date.parse(ack.observedAt) && Date.parse(ack.observedAt) <= Date.parse(result.observedAt),
    'CONTRACTS_CHECK_ONLY_SUBMISSION_CHANGED');
    return { stage, records: triplet.map(digest) };
  });
  return digest(attestations);
}

function verifyMirror(cwd, github) {
  const base = '/repos/' + publication.repository;
  const verifyHead = () => {
    const pull = github.read(base + '/pulls/' + held.mirror.pullRequest);
    check(pull.draft === true && pull.state === 'open' && pull.number === held.mirror.pullRequest
      && pull.base?.repo?.id === publication.repositoryId && pull.head?.repo?.id === publication.repositoryId
      && pull.head.sha === held.mirror.commit, 'CONTRACTS_CHECK_ONLY_MIRROR_CHANGED');
  };
  verifyHead();
  const commit = github.read(base + '/git/commits/' + held.mirror.commit);
  const tree = github.read(base + '/git/trees/' + commit.tree.sha + '?recursive=1');
  check(tree.truncated === false, 'CONTRACTS_CHECK_ONLY_MIRROR_TREE_INCOMPLETE');
  const remote = new Map(tree.tree.filter(row => row.type === 'blob').map(row => [row.path, row.sha]));
  const local = git(cwd, ['ls-tree', '-r', held.candidateSha, '--', publication.sourceRoot]).split('\n');
  check(local.length === 1228, 'CONTRACTS_CHECK_ONLY_HELD_SOURCE_CHANGED');
  for (const entry of local) {
    const [metadata, path] = entry.split('\t');
    const [mode, type, sha] = metadata.split(' ');
    const mirrorPath = publication.targetRoot + path.slice(publication.sourceRoot.length);
    check(mode === '100644' && type === 'blob' && remote.get(mirrorPath) === sha, 'CONTRACTS_CHECK_ONLY_MIRROR_BYTES_CHANGED');
  }
  verifyHead();
}

async function prepare(saved, native, output) {
  check(saved && native && output, 'CONTRACTS_CHECK_ONLY_INPUT_REQUIRED');
  const cwd = resolve(import.meta.dirname, '..');
  const github = readGitHub({ config: githubConfigDirectory() });
  const account = github.read('/user'), repo = github.read(repository);
  check(owner(account) && repo.id === repositoryId && repo.full_name === repository.slice(7), 'CONTRACTS_CHECK_ONLY_GITHUB_IDENTITY_MISMATCH');
  const active = await readActiveHandover({ get: github.read });
  check(active?.deploymentId === contracts.handoverId && active.controllerSha === contracts.controllerSha
    && active.databaseReceiptId === contracts.databaseReceiptId, 'CONTRACTS_CHECK_ONLY_CONTROLLER_CHANGED');
  const holdRecordHash = await verifyHeldContractsBoundary(github);
  const submissionEvidenceDigest = verifySubmission(cwd, saved);
  verifyMirror(cwd, github);
  const { observedAt, stages } = readJson(native);
  const evidence = { kind: contracts.kind, candidateSha: contracts.candidateSha,
    packageTreeSha256: contracts.packageTreeSha256, zipSha256: contracts.zipSha256, submissionEvidenceDigest,
    observedAt, stages, mirror: held.mirror, holdReceiptId: held.receiptId, holdRecordHash };
  verifyStageEvidence(evidence, digest(evidence));
  writeFileSync(output, canonical(evidence) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ evidenceDigest: digest(evidence), candidateSha: evidence.candidateSha, holdReceiptId: evidence.holdReceiptId }));
}

async function record(output, env) {
  check(output && env.GH_TOKEN && env.CONTRACTS_STAGE_EVIDENCE, 'CONTRACTS_CHECK_ONLY_PROTECTED_RUN_REQUIRED');
  const evidenceDigest = env.CONTRACTS_STAGE_EVIDENCE_DIGEST;
  const evidence = verifyStageEvidence(JSON.parse(env.CONTRACTS_STAGE_EVIDENCE), evidenceDigest);
  const github = readGitHub({ token: env.GH_TOKEN });
  const runId = Number(env.GITHUB_RUN_ID);
  check(Number.isSafeInteger(runId) && runId > 0, 'CONTRACTS_CHECK_ONLY_PROTECTED_RUN_REQUIRED');
  const run = github.read(repository + '/actions/runs/' + runId);
  const branch = () => github.read(repository + '/branches/main');
  verifyProtectedStageRun({ env, branch: branch(), run, evidenceDigest });
  await verifyHeldContractsBoundary(github);
  verifyProtectedStageRun({ env, branch: branch(), run, evidenceDigest });
  verifyStageEvidence(evidence, evidenceDigest);
  writeFileSync(output, canonical(stageReceipt({ evidence, evidenceDigest, run })) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Verified check-only evidence. Deprecated Invoices remains on tester hold.');
}

try {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'prepare' && args.length === 3) await prepare(...args);
  else if (mode === 'record' && args.length === 1) await record(args[0], process.env);
  else throw new Error('CONTRACTS_CHECK_ONLY_USAGE');
} catch (error) {
  console.error(error.code || (String(error.message).startsWith('CONTRACTS_CHECK_ONLY_') ? error.message : 'CONTRACTS_CHECK_ONLY_READBACK_REFUSED'));
  process.exitCode = 1;
}
