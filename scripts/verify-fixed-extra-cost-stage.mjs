import { readFileSync, writeFileSync } from 'node:fs';
import { requireCondition, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { assertNativeHandoverState, nativeCompatibilityReader } from './lib/rapid-release/compatibility.mjs';
import { assertSmokeProof } from './lib/rapid-release/engine.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, vercelProvider } from './lib/rapid-release/providers.mjs';
import { readStemFixedReporterPredecessor } from './lib/rapid-release/monthly-office-reporter-lineage.mjs';
import { runStagedSmoke } from './lib/rapid-release/smoke.mjs';
import { assertTradeFxRuntimeContinuity, assertTradeFxRuntimeDeployment } from './lib/rapid-release/trade-fx-runtime-profile.mjs';
import { bindDedicatedReporterConfig } from './lib/rapid-release/trade-fx-dedicated-reporter-read.mjs';

const pins = targets();
const repo = '/repos/' + pins.repository;
const workflow = '.github/workflows/fcos-fixed-charge-stage-recovery.yml';
const candidate = '226cfb8a5b0974f35bfb313970ab57f58376631a';
const controller = '9f5b9e943a275e33e4af70f9617cd0bbd1cb708b';
const manifest = JSON.parse(readFileSync('artifact/manifest.json', 'utf8'));
const manifestHash = validateManifest(manifest);
const check = (condition, code = 'FIXED_CHARGE_RECOVERY_SCOPE_INVALID') => requireCondition(condition, code);
check(manifestHash === '91cfaf0dc7ac012115781db621e190c13621f4b29351416598a2ca0cacab8ee5'
  && manifest.candidate.sha === candidate && manifest.controllerSha === controller);
const env = process.env;
check(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === pins.repository && env.GITHUB_ACTOR === pins.account
  && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_REF === 'refs/heads/main'
  && env.GITHUB_WORKFLOW_REF === pins.repository + '/' + workflow + '@refs/heads/main');
check(env.FCOS_RAPID_RELEASE_ENABLED === 'true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID === '8524824753',
  'FIXED_CHARGE_PROTECTED_OWNER_NOT_BOUND');
const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: candidate });
const { user, repo: repository } = await github.identity();
check(user.id === 41898282 && repository.id === 1278654816);
const original = repo + '/actions/runs/49207143828';
const [run, approvals, jobs] = await Promise.all([github.read(original), github.read(original + '/approvals'),
  github.read(original + '/attempts/1/jobs?per_page=100')]);
check(run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'failure'
  && run.id === 49207143828 && run.display_title === 'FCOS rapid resume ' + manifestHash + ' ' + candidate
  && run.actor.id === repository.owner.id && run.triggering_actor.id === repository.owner.id
  && approvals.length === 0 && jobs.jobs.some(job => job.name === 'go-live' && job.conclusion === 'skipped'));
const journal = new DeploymentJournal({ github, releaseId: manifest.releaseId, manifestHash,
  actorIds: [user.id, repository.owner.id] });
const provider = vercelProvider({ manifest, github, env });
const compatibility = nativeCompatibilityReader({ provider, env });
async function verifyBaseline() {
  const branch = await github.read(repo + '/branches/main');
  check(branch.protected && branch.commit.sha === env.GITHUB_SHA);
  // The protected job supplies the pointer. The current finalized database owner
  // must still match that immutable handover before smoke or receipt publication.
  const handover = assertPermanentHandover(
    await github.read(repo + '/deployments/' + env.FCOS_RAPID_RELEASE_HANDOVER_ID), manifest, repository.owner.id);
  check(handover.databaseReceiptId === 244);
  await assertNativeHandoverState({ handover, env });
  await journal.assertNoUnresolvedOtherRelease();
  const current = await compatibility({ manifest });
  check(current.sha === manifest.previous.sha && current.currentDeploymentId === manifest.previous.deploymentId
    && current.configurationDigest === manifest.previous.configurationDigest && current.schemaDigest === manifest.previous.schemaDigest,
  'FIXED_CHARGE_RECOVERY_BASELINE_CHANGED');
  assertTradeFxRuntimeContinuity(manifest, current);
}
await verifyBaseline();
const chain = await journal.read();
const events = chain.map(row => row.payload.event);
check(chain.map(row => row.id).join(',') === '8524882588,8524882789,8524886290,8524887690,8524949982'
  && events.join(',') === 'release.prepared,build.passed,stage.intent,stage.result,obstacle.detected'
  && pendingOperations(chain).length === 0, 'FIXED_CHARGE_ORIGINAL_JOURNAL_CHANGED');
const { result: originalStage, outcome } = chain[3].payload.data;
const observed = await provider.ready(originalStage.id);
const raw = await provider.rawDeployment(originalStage.id);
check(outcome === 'applied' && originalStage.id === 'dpl_H2RwQX5CbEnDv1W3JqUGjGgwBetM'
  && observed.id === originalStage.id && observed.state === 'READY' && observed.target === 'production'
  && observed.sha === candidate && observed.manifestHash === manifestHash && observed.buildId === manifest.build.buildId
  && observed.artifactDigest === originalStage.artifactDigest && Array.isArray(raw.alias) && raw.alias.length === 0);
assertTradeFxRuntimeDeployment(manifest, observed);
check(bindDedicatedReporterConfig(await provider.dedicatedTradeFxReporterConfiguration()) === manifest.reporterConfigDigest);
await readStemFixedReporterPredecessor({ github, manifest });
let proof;
try {
  proof = await runStagedSmoke({ manifest, staged: observed, env });
} catch (error) {
  const code = /^SMOKE_[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'FIXED_CHARGE_SMOKE_FAILED';
  writeFileSync('fixed-charge-recovery.json', JSON.stringify({ passed: false, code, diagnostic: error.smokeBrowserDiagnostic }));
  throw Error(code);
}
assertSmokeProof(proof, manifest, observed);
await verifyBaseline();
const receipt = await journal.append('smoke.passed', proof, { expectedPreviousHash: chain.at(-1).payload.recordHash, idempotent: true });
check(Number.isSafeInteger(receipt.id));
writeFileSync('fixed-charge-recovery.json', JSON.stringify({ passed: true, receiptId: receipt.id, stageId: observed.id,
  buildId: observed.buildId, modules: proof.modules.length, businessWrites: proof.businessWrites, witness: proof.fixedExtraCost }));
