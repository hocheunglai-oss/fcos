import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from "node:url";
import { artifactDigest, assertBuildArtifact, credentialFreeBuildEnvironment } from './lib/rapid-release/build.mjs';
import { digest, git, isSha, publicBuildEnvironment, requireCondition as check, sourceSnapshot, targets } from './lib/rapid-release/contract.mjs';
import { isOutlookNomBPreviewBaseline } from './lib/rapid-release/outlook-nom-b-preview-plan.mjs';
import { RAPID_VERCEL_CLI_VERSION } from './lib/rapid-release/providers.mjs';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';

const focusedTests = [
  'nomBPreviewIdentity', 'outlookHostedMailboxToken', 'outlookPilotMailbox', 'outlookHostedFilingConnection',
  'outlookHostedSources', 'outlookHostedHandoff', 'outlookHostedBuildBudget', 'fcunoIdentityFederation', 'fcunoSessionProof',
].map(name => `tests/${name}.test.js`);

export function previewBuildInputs({ candidateDirectory, candidateSha, baselineSha, variables }) {
  check(isOutlookNomBPreviewBaseline(candidateSha, baselineSha), 'PREVIEW_BUILD_BASELINE_REFUSED');
  const parent = git(candidateDirectory, ['show', '-s', '--format=%P', candidateSha]);
  const tree = sourceSnapshot(candidateDirectory);
  check(tree.sha === candidateSha && (candidateSha !== 'e0535c3e65b4b6782183257640affa06160edced'
    || parent === baselineSha), 'PREVIEW_BUILD_CANDIDATE_REFUSED');
  const candidate = { sha: tree.sha, sourceDigest: tree.sourceDigest, lockDigest: tree.lockDigest };
  const publicEnvironment = publicBuildEnvironment(variables);
  check(publicEnvironment.VITE_FCOS_ENABLE_FCUNO_OIDC === 'true'
    && publicEnvironment.FCOS_ENABLE_FCUNO_FEDERATION === 'true'
    && publicEnvironment.FCUNO_IDENTITY_ISSUER === FCOS_CONNECTION_POLICY.integrations.fcunoIdentityFederation.issuer,
  'PREVIEW_BUILD_FEDERATION_REQUIRED');
  const buildId = digest({ target: 'preview', candidate, publicEnvironment, node: process.version, vercelCli: RAPID_VERCEL_CLI_VERSION });
  return { candidate, build: { buildId, publicEnvironment } };
}

function main(environment) {
  const controllerSha = environment.NOM_B_PREVIEW_TRUSTED_SHA;
  const controllerDirectory = fileURLToPath(new URL('../', import.meta.url));
  check(isSha(controllerSha) && git(controllerDirectory, ['rev-parse', 'HEAD']) === controllerSha
    && !git(controllerDirectory, ['status', '--porcelain', '--untracked-files=no']), 'PREVIEW_BUILD_CONTROLLER_REFUSED');
  const cwd = resolve(environment.NOM_B_PREVIEW_CANDIDATE_DIRECTORY);
  const manifest = previewBuildInputs({ candidateDirectory: cwd, candidateSha: environment.NOM_B_PREVIEW_CANDIDATE_SHA,
    baselineSha: environment.NOM_B_PREVIEW_BASELINE_SHA, variables: JSON.parse(environment.NOM_B_PREVIEW_PUBLIC_ENVIRONMENT) });
  const temporary = environment.RUNNER_TEMP || tmpdir();
  const isolated = mkdtempSync(join(temporary, 'fcos-outlook-preview-'));
  const env = credentialFreeBuildEnvironment(manifest, { PATH: environment.PATH, TMPDIR: temporary, FCOS_RAPID_BUILD_HOME: isolated });
  const run = (executable, args) => execFileSync(executable, args, {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 480_000, maxBuffer: 16 * 1024 * 1024,
  }).toString();
  const vercel = join(cwd, '.vercel');
  const output = join(vercel, 'output');
  const { projectId, teamId } = targets();
  mkdirSync(vercel, { mode: 0o700 });
  writeFileSync(join(vercel, 'project.json'), JSON.stringify({ projectId, orgId: teamId, projectName: 'fcos',
    settings: { framework: 'vite', rootDirectory: null, nodeVersion: '24.x', installCommand: 'npm ci', buildCommand: 'npm run build' },
  }), { flag: 'wx', mode: 0o600 });
  writeFileSync(join(vercel, '.env.preview.local'), Object.entries(manifest.build.publicEnvironment)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n'), { flag: 'wx', mode: 0o600 });
  const cli = run('vercel', ['--version']).trim().replace(/^Vercel CLI /, '');
  check(cli === RAPID_VERCEL_CLI_VERSION, 'PREVIEW_BUILD_CLI_VERSION_REFUSED');
  const start = Date.now();
  run('vercel', ['build', '--environment', 'preview', '--standalone', '--yes']);
  run('node', ['--test', ...focusedTests]);
  run('npm', ['run', 'typecheck']);
  run('npm', ['run', 'verify:performance']);
  const audit = JSON.parse(readFileSync(join(output, 'builds.json'), 'utf8'));
  check(audit.target === 'preview' && audit.cliVersion === RAPID_VERCEL_CLI_VERSION && !Object.hasOwn(audit, 'error')
    && sourceSnapshot(cwd).sourceDigest === manifest.candidate.sourceDigest, 'PREVIEW_BUILD_NATIVE_PROOF_REFUSED');
  const receipt = { target: 'preview', controllerSha, candidateSha: manifest.candidate.sha, sourceDigest: manifest.candidate.sourceDigest,
    lockDigest: manifest.candidate.lockDigest, buildId: manifest.build.buildId, artifactDigest: artifactDigest(output),
    qualityPassed: true, performancePassed: true, vercelCli: RAPID_VERCEL_CLI_VERSION, node: process.version,
    elapsedMs: Date.now() - start };
  const proof = assertBuildArtifact(cwd, receipt, manifest);
  check(proof.inventory.some(({ path }) => path.startsWith('functions/') && path.endsWith('.vc-config.json')),
    'PREVIEW_BUILD_FUNCTIONS_REQUIRED');
  writeFileSync(resolve(environment.NOM_B_PREVIEW_BUILD_RECEIPT), JSON.stringify({ receipt,
    manifest: { candidate: manifest.candidate, build: { buildId: manifest.build.buildId } },
  }) + '\n', { flag: 'wx', mode: 0o600 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(process.env); } catch (error) {
    console.error(/^PREVIEW_BUILD_[A-Z_]+$/u.test(error?.message) ? error.message : 'NOM_B_PREVIEW_BUILD_REFUSED');
    process.exitCode = 1;
  }
}
