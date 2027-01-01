import { execFileSync } from 'node:child_process';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { qualifyOutlookFixturePrerequisites } from './lib/rapid-release/outlook-nom-b-fixture-qualification.mjs';
import { isolatedNomBJwtScope } from './lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { verifyNomBRollbackInstallationReceipt } from './lib/rapid-release/outlook-nom-b-rollback-actor-native.mjs';

function localReader() {
  const runtime = providerRuntime('github');
  const read = (...args) => JSON.parse(execFileSync(runtime.command, ['api', ...args, ...runtime.injectedArgs], {
    env: runtime.env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
  }));
  const user = read('/user');
  const repo = read('/repos/' + targets().repository);
  check(user.id === 265701760 && repo.id === 1278654816 && repo.full_name === targets().repository,
    'NOM_B_FIXTURE_QUALIFICATION_REPOSITORY_CHANGED');
  return { read: path => read(path), pages: path => read('--paginate', '--slurp', path).flat() };
}

const env = process.env;
const hosted = env.GITHUB_ACTIONS === 'true';
if (hosted) {
  check(env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_REPOSITORY_ID === '1278654816'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/.github/workflows/fcos-outlook-nom-b-fixture-qualification.yml@refs/heads/main'
    && env.GITHUB_ACTOR === targets().account, 'NOM_B_FIXTURE_QUALIFICATION_RUNNER_REQUIRED');
}
const github = hosted ? githubClient({ token: env.GITHUB_TOKEN }) : localReader();
const purpose = env.FCOS_NOM_B_QUALIFICATION_PURPOSE || 'readback';
check(['readback', 'rollback', 'devee-rollback'].includes(purpose), 'NOM_B_FIXTURE_QUALIFICATION_PURPOSE_INVALID');
let result;
if (purpose === 'rollback' || purpose === 'devee-rollback') {
  const liveApp = env.FCOS_NOM_B_QUALIFICATION_LIVE_APP;
  check(isSha(liveApp), 'NOM_B_ROLLBACK_QUALIFICATION_LIVE_APP_REQUIRED');
  await Promise.all([verifyNomBRollbackInstallationReceipt(github), verifyNomBProductionFilingOff(liveApp)]);
  const binding = { kind: 'nomination-rollback-qualification/v1', liveApp, installedReceipt: 8975974812,
    connectionQualificationDigest: isolatedNomBJwtScope.qualificationDigest, filingOff: true, bothPreviewsProtected: true,
    ...(purpose === 'devee-rollback' ? { salesforceEnvironment: 'devee' } : {}) };
  result = { binding, evidenceDigest: digest(binding) };
} else {
  result = await qualifyOutlookFixturePrerequisites({ github });
}
console.log(JSON.stringify(result));
