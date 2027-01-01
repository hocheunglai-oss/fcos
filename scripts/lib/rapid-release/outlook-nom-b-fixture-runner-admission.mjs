import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { outlookFixtureRelease as installed } from './outlook-nom-b-fixture-qualification.mjs';
import { isolatedNomBHostPlan, rollbackHostKind } from './outlook-nom-b-isolated-host-provision.mjs';
import { verifyIsolatedNomBArtifact } from './outlook-nom-b-isolated-vercel-command.mjs';
import { nativeWorkflowPath } from './providers.mjs';

const workflow = '.github/workflows/fcos-outlook-nom-b-fixture-qualification.yml';
const repo = '/repos/' + targets().repository;
const positive = id => Number.isSafeInteger(id) && id > 0;
const owner = user => user?.id === 265701760 && user.login === targets().account;
const sameRepo = row => row?.id === 1278654816 && row.full_name === targets().repository;
const success = row => row?.status === 'completed' && row.conclusion === 'success';

// Input consistency only. The protected owner must obtain the expected digest
// independently from the reviewed plan. Neither this digest nor a successful
// qualification grants a lock, creates an owner, or authorizes a submission.
export function outlookFixtureReviewDigest({ hostPlan, operator, runId, artifactId }) {
  check(hostPlan?.kind === 'fcos-outlook-nom-b-isolated-host/v1', 'NOM_B_FIXTURE_REQUIRES_READBACK_HOST');
  const { planHash } = isolatedNomBHostPlan(hostPlan);
  return digest({ kind: 'fcos-outlook-nom-b-fixture-review/v1', planHash, operator, runId, artifactId });
}

function checkPrivateReview({ hostPlan, reviewedPlan: plan, operator, pdfs, runId, artifactId, reviewDigest }) {
  const target = fcosSalesforceEnvironment('production');
  const baseline = plan?.baseline;
  check(positive(runId) && positive(artifactId) && isDigest(reviewDigest)
    && outlookFixtureReviewDigest({ hostPlan, operator, runId, artifactId }) === reviewDigest
    && plan && digest(plan) === hostPlan.fixturePlanDigest && plan.installedReceipt === installed.installedReceipt
    && plan.deveePackageSha256 === installed.packageSha256 && isDigest(plan.nativeDeveeFixtureEvidence)
    && isDigest(plan.fixtureIntent) && plan.nominationPrefix === hostPlan.nominationPrefix
    && plan.transactionMode === 'all_or_none' && plan.parentMode === 'protected_fixture_factory'
    && plan.org === target.orgId && baseline?.org === target.orgId && baseline.controller === hostPlan.controller
    && baseline.liveDeployment === hostPlan.liveDeployment && !Object.hasOwn(baseline, 'stagedDeployment')
    && baseline.mailbox === 'fcos-outlook-pilot@cosulich.com.hk' && /^005[A-Za-z0-9]{15}$/u.test(baseline.actor)
    && operator?.username === target.username && /^005[A-Za-z0-9]{15}$/u.test(operator.id)
    && operator.id !== baseline.actor && /^0PS[A-Za-z0-9]{15}$/u.test(operator.permissionSetId)
    && plan.fixtureWindowSeconds === 600 && !Object.hasOwn(plan, 'prepareExpiresAt'),
  'NOM_B_FIXTURE_PRIVATE_REVIEW_CHANGED');
  check(Array.isArray(plan.reviewed) && plan.reviewed.length === 2
    && new Set(plan.reviewed.map(row => row?.reviewedPdfSha256)).size === 2
    && ['email_body', 'pdf_attachment'].every(sourceKind => {
      const row = plan.reviewed.find(item => item?.sourceKind === sourceKind);
      const bytes = pdfs?.[sourceKind];
      return row?.recordType === 'Buyer' && row.slot === 'NOM B' && row.name === 'FCOS NOM B Pilot | ' + sourceKind
        && Buffer.isBuffer(bytes) && bytes.length > 0 && row.bytes === bytes.length
        && digest(bytes) === row.reviewedPdfSha256;
    }), 'NOM_B_FIXTURE_PRIVATE_PAIR_CHANGED');
}

// The qualification workflow uploads from two locations (workspace and
// RUNNER_TEMP). Never extract paths supplied by a ZIP to the local filesystem.
function verifyArchive({ directory, hostPlan, archive, artifact }) {
  check(Buffer.isBuffer(archive) && archive.length > 0 && archive.length <= 2 * 1024 * 1024
    && artifact.digest === 'sha256:' + digest(archive), 'NOM_B_FIXTURE_ARCHIVE_DIGEST_CHANGED');
  const files = verifyIsolatedNomBArtifact({ directory, plan: hostPlan });
  const temp = mkdtempSync(join(tmpdir(), 'nom-b-fixture-archive-'));
  try {
    const path = join(temp, 'qualification.zip');
    writeFileSync(path, archive, { mode: 0o600, flag: 'wx' });
    const unzip = args => execFileSync('unzip', args, {
      timeout: 5000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const names = unzip(['-Z1', path]).toString('utf8').trimEnd().split('\n');
    const qualification = 'nomination-fixture-qualification.json';
    const receipt = 'build-receipt.json';
    const find = name => names.find(entry => entry === name || entry.endsWith('/' + name));
    const build = find(receipt);
    const proof = find(qualification);
    check(names.length === files.length + 2 && build && proof && names.every(name =>
      name.split('/').every(part => /^[A-Za-z0-9._-]+$/u.test(part) && part !== '.' && part !== '..')),
    'NOM_B_FIXTURE_ARCHIVE_FILES_CHANGED');
    const read = name => unzip(['-p', path, name]);
    const prefix = build.slice(0, -receipt.length);
    const evidence = JSON.parse(read(proof));
    check(digest(evidence.binding) === evidence.evidenceDigest, 'NOM_B_FIXTURE_ARCHIVE_FILES_CHANGED');
    if (hostPlan.kind === rollbackHostKind) {
      check(evidence.binding?.kind === 'nomination-rollback-qualification/v1'
        && evidence.binding.liveApp === hostPlan.liveApp
        && evidence.binding.salesforceEnvironment === hostPlan.salesforceEnvironment
        && evidence.binding.installedReceipt === hostPlan.rollbackInstalledReceipt
        && evidence.binding.connectionQualificationDigest === hostPlan.qualificationDigest
        && evidence.binding.filingOff === true && evidence.binding.bothPreviewsProtected === true,
      'NOM_B_FIXTURE_ARCHIVE_FILES_CHANGED');
    } else check(evidence.evidenceDigest === hostPlan.qualificationDigest, 'NOM_B_FIXTURE_ARCHIVE_FILES_CHANGED');
    check(read(build).equals(readFileSync(join(directory, receipt)))
      && files.every(([file, hash]) => {
        const name = prefix + '.vercel/output/' + file;
        return names.includes(name) && digest(read(name)) === hash;
      }), 'NOM_B_FIXTURE_ARCHIVE_FILES_CHANGED');
  } catch {
    throw Error('NOM_B_FIXTURE_ARCHIVE_CONTENT_CHANGED');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function inspectQualificationArtifact({ github, directory, hostPlan, runId, artifactId }) {
  const route = repo + '/actions/runs/' + runId;
  const run = await github.read(route);
  check(run?.id === runId && sameRepo(run.repository) && sameRepo(run.head_repository)
    && run.run_attempt === 1 && owner(run.actor) && owner(run.triggering_actor) && success(run)
    && run.head_branch === 'main' && run.event === 'workflow_dispatch'
    && isSha(run.head_sha) && nativeWorkflowPath(run) === workflow,
  'NOM_B_FIXTURE_QUALIFICATION_PRODUCER_CHANGED');
  const [jobs, artifacts, producer, controller, branch] = await Promise.all([
    github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/artifacts?per_page=100'),
    github.read(repo + '/git/commits/' + run.head_sha),
    github.read(repo + '/git/commits/' + hostPlan.controller),
    github.read(repo + '/branches/main'),
  ]);
  // A merge SHA can differ from the controller, but the complete Git tree
  // (including the qualification workflow and both lockfiles) must match.
  check(branch?.protected === true && branch.name === 'main'
    && producer?.sha === run.head_sha && controller?.sha === hostPlan.controller
    && isSha(controller.tree?.sha) && producer.tree?.sha === controller.tree.sha,
  'NOM_B_FIXTURE_QUALIFICATION_SOURCE_CHANGED');
  const job = jobs?.jobs?.[0];
  check(jobs?.total_count === 1 && jobs.jobs.length === 1 && positive(job?.id)
    && job.name === 'qualify' && job.run_id === runId && job.run_attempt === 1
    && job.head_sha === run.head_sha && success(job), 'NOM_B_FIXTURE_QUALIFICATION_JOB_CHANGED');
  const artifact = artifacts?.artifacts?.[0];
  const artifactKind = hostPlan.salesforceEnvironment === 'devee' ? 'devee-rollback' : hostPlan.kind === rollbackHostKind ? 'rollback' : 'fixture';
  check(artifacts?.total_count === 1 && artifacts.artifacts.length === 1 && artifact?.id === artifactId
    && artifact.expired === false && artifact.name === 'nomination-' + artifactKind + '-qualification-' + runId
    && artifact.workflow_run?.id === runId && artifact.workflow_run.head_sha === run.head_sha
    && Date.parse(artifact.created_at) >= Date.parse(job.started_at)
    && Date.parse(artifact.created_at) <= Date.parse(job.completed_at),
  'NOM_B_FIXTURE_QUALIFICATION_ARTIFACT_CHANGED');
  const archive = await github.archive(repo + '/actions/artifacts/' + artifactId + '/zip');
  verifyArchive({ directory, hostPlan, archive, artifact });
  return { controllerSha: hostPlan.controller, producerSha: run.head_sha, treeSha: controller.tree.sha,
    runId, jobId: job.id, artifactId, archiveDigest: artifact.digest };
}

// Read-only preparation for a NEW operation. Always use the original journal
// for recovery, including after the preparation deadline has elapsed.
// github.read and github.archive must be target-locked native GET adapters.
export async function inspectOutlookFixtureRunnerInputs({ github, directory, ...input }) {
  checkPrivateReview(input);
  const qualified = await inspectQualificationArtifact({ github, directory, ...input });
  checkPrivateReview(input);
  return { status: 'inputs_verified_only', writeAuthorized: false, installedReceipt: installed.installedReceipt,
    reviewDigest: input.reviewDigest, ...qualified };
}

export function outlookRollbackArtifactReviewDigest({ hostPlan, runId, artifactId }) {
  check(hostPlan?.kind === rollbackHostKind && positive(runId) && positive(artifactId), 'NOM_B_ROLLBACK_ARTIFACT_REVIEW_INVALID');
  return digest({ kind: 'fcos-outlook-nom-b-rollback-artifact-review/v1', planHash: isolatedNomBHostPlan(hostPlan).planHash,
    runId, artifactId });
}

export async function inspectOutlookRollbackRunnerArtifact({ github, directory, hostPlan, runId, artifactId, reviewDigest }) {
  const expected = () => outlookRollbackArtifactReviewDigest({ hostPlan, runId, artifactId });
  check(reviewDigest === expected(), 'NOM_B_ROLLBACK_ARTIFACT_REVIEW_INVALID');
  const qualified = await inspectQualificationArtifact({ github, directory, hostPlan, runId, artifactId });
  check(reviewDigest === expected(), 'NOM_B_ROLLBACK_ARTIFACT_REVIEW_INVALID');
  return { status: 'inputs_verified_only', writeAuthorized: false, installedReceipt: hostPlan.rollbackInstalledReceipt,
    reviewDigest, ...qualified };
}
