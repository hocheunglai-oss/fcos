import { canonical, digest, assertAuthorization, requireCondition } from './contract.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonicalFcosE2eCandidateUrl } from '../../verify-e2e-candidate.mjs';
import { activatesStaffPaymentReporter } from './trade-fx-runtime-profile.mjs';
import { executeOperation } from './engine.mjs';
import { staffPaymentJobName, staffPaymentProbePurpose } from './staff-payment-cutover-policy.mjs';

const production = fcosSalesforceEnvironment('production');
const failure = 'STAFF_PAYMENT_PREALIAS_READINESS_UNVERIFIED';
const safeActorContext = /^[-.A-Za-z0-9]+\.actions\.githubusercontent\.com$/u;
const eventList = journal => journal.read().then(rows => rows.map(row => row.payload));

/** Mint a GitHub job-scoped assertion and invoke only the isolated candidate. */
export async function verifyStagedStaffPaymentReporter({ manifest, staged, env = process.env, fetchImpl = fetch }) {
  requireCondition(activatesStaffPaymentReporter(manifest), failure);
  const activation = manifest.prerequisites.plan.staffPaymentOption1.activation;
  const manifestHash = digest(manifest);
  requireCondition(env.GITHUB_SHA === activation.dispatcherSha
    && env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && typeof env.ACTIONS_ID_TOKEN_REQUEST_TOKEN === 'string'
    && /^dpl_[A-Za-z0-9]+$/u.test(staged.id || '') && staged.buildId === manifest.build.buildId
    && staged.manifestHash === manifestHash, failure);
  let assertionUrl;
  try { assertionUrl = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL); } catch { requireCondition(false, failure); }
  requireCondition(assertionUrl.protocol === 'https:' && !assertionUrl.username && !assertionUrl.password
    && !assertionUrl.port && !assertionUrl.hash && safeActorContext.test(assertionUrl.hostname), failure);
  assertionUrl.searchParams.set('audience', `fcos:${staffPaymentProbePurpose}:${staged.id}:${staged.buildId}:${manifestHash}`);
  const timeout = AbortSignal.timeout(23000);
  const common = { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: timeout };
  const tokenResponse = await fetchImpl(assertionUrl, { ...common, headers: { authorization: 'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN } });
  requireCondition(tokenResponse.status === 200, failure);
  const { value } = await tokenResponse.json();
  requireCondition(typeof value === 'string' && /^[A-Za-z0-9_.-]{1,8192}$/u.test(value), failure);
  const origin = canonicalFcosE2eCandidateUrl(staged.url);
  requireCondition(new URL(origin).origin !== manifest.targets.origin
    && (!env.FCOS_E2E_VERCEL_BYPASS || /^[a-zA-Z0-9]{32}$/u.test(env.FCOS_E2E_VERCEL_BYPASS)), failure);
  const request = { version: 1, purpose: staffPaymentProbePurpose, deploymentId: staged.id, buildId: staged.buildId, manifestHash };
  const response = await fetchImpl(new URL('/api/internal/staff-payment-readiness', origin), {
    ...common, method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + value,
      ...(env.FCOS_E2E_VERCEL_BYPASS ? { 'x-vercel-protection-bypass': env.FCOS_E2E_VERCEL_BYPASS } : {}) },
    body: JSON.stringify(request),
  });
  requireCondition(response.status === 200, failure);
  const expected = { ...request, ok: true, orgId: production.orgId, reportingActorHash: manifest.reportingActorHash,
    positiveHttp: 200, negativeHttp: 401, returnedRows: 0, businessWrites: 0 };
  requireCondition(canonical(await response.json()) === canonical(expected), failure);
  return expected;
}

export async function ensureStaffPaymentCutover({ manifest, approval, staged, journal, provider, native,
  verifyReporter = verifyStagedStaffPaymentReporter, env, execute = executeOperation }) {
  assertAuthorization(approval, manifest, staged);
  requireCondition(activatesStaffPaymentReporter(manifest), failure);
  const manifestHash = digest(manifest);
  const plan = manifest.prerequisites.plan;
  const activation = plan.staffPaymentOption1.activation;
  const chain = await eventList(journal);
  const prerequisites = chain.find(event => event.event === 'prerequisites.passed')?.data;
  const smoke = chain.find(event => event.event === 'prerequisites.smoke_passed'
    && event.data.deploymentId === staged.id && event.data.buildId === staged.buildId
    && prerequisites && event.data.prerequisiteDigest === digest(prerequisites))?.data;
  requireCondition(prerequisites?.passed === true && prerequisites.manifestHash === manifestHash
    && prerequisites.salesforce?.order === 'devee-mirror-qat-production' && prerequisites.salesforce.mirrorVerified === true
    && prerequisites.salesforce.fingerprint === plan.salesforceFingerprint
    && prerequisites.salesforce.sourceTreeHash === plan.salesforceSourceTreeHash
    && smoke?.passed === true && smoke.businessWrites === 0, failure);

  const probe = await verifyReporter({ manifest, staged, env });
  const first = await native.read();
  requireCondition(first.orgId === production.orgId && first.actorId === activation.financeActorId
    && probe.orgId === production.orgId && probe.reportingActorHash === manifest.reportingActorHash
    && probe.manifestHash === manifestHash && probe.deploymentId === staged.id && probe.buildId === staged.buildId
    && probe.positiveHttp === 200 && probe.negativeHttp === 401 && probe.returnedRows === 0 && probe.businessWrites === 0, failure);
  const layout = plan.salesforceFingerprint;
  const request = { manifestHash, deploymentId: staged.id, buildId: staged.buildId, salesforceFingerprint: layout,
    orgId: first.orgId, actorId: first.actorId, settingId: first.settings.recordId, cronExpression: activation.cronExpression,
    jobName: staffPaymentJobName, baseline: { ...first.settings, staffPayment: false }, reporterProofDigest: digest(probe) };
  const matchesBase = observed => observed.orgId === first.orgId && observed.actorId === first.actorId
    && canonical({ ...observed.settings, staffPayment: false }) === canonical(request.baseline);
  const saved = name => chain.find(event => event.event === name);
  requireCondition(!first.settings.staffPayment || saved('staff_payment.enable.intent'), failure);
  requireCondition(first.schedule || !saved('staff_payment.schedule.result'), failure);
  requireCondition(!first.schedule || saved('staff_payment.schedule.intent') || first.schedule.classVerified === true, failure);
  requireCondition(first.settings.staffPayment || !saved('staff_payment.enable.result'), failure);
  const live = await provider.currentProduction();
  requireCondition((live.id === manifest.previous.deploymentId && live.sha === manifest.previous.sha)
    || (live.id === staged.id && live.sha === manifest.candidate.sha && saved('staff_payment.cutover_verified')), failure);
  const baseAlias = async () => {
    const live = await provider.currentProduction();
    requireCondition(live.id === manifest.previous.deploymentId && live.sha === manifest.previous.sha, failure);
  };
  async function apply(phase, operation, intent, effect, before) {
    const earlier = saved(phase + '.intent');
    requireCondition(!earlier || earlier.data.requestHash === digest(intent), failure);
    const tryRead = async (ack) => {
      const state = await native.read();
      requireCondition(matchesBase(state), failure);
      const observed = effect(state, ack);
      return observed ? { outcome: 'applied', result: observed } : { outcome: 'unknown' };
    };
    return execute({ phase, manifest, journal, request: intent, provider: {
      async assertOwnership() {
        await provider.verifyApproval(approval, { manifest, staged });
        await provider.assertOwnership({ phase: 'prerequisites', manifest, manifestHash });
        await baseAlias();
        assertAuthorization(approval, manifest, staged);
      },
      discover: () => tryRead(),
    }, async submit() {
      const state = await native.read();
      requireCondition(matchesBase(state) && before(state), failure);
      await baseAlias();
      assertAuthorization(approval, manifest, staged);
      const ack = await native.submit(operation, state);
      const result = await tryRead(ack);
      requireCondition(result.outcome === 'applied', failure);
      return result.result;
    } });
  }

  const scheduled = first.schedule && !saved('staff_payment.schedule.intent') ? { scheduleId: first.schedule.id, reused: true }
    : await apply('staff_payment.schedule', 'schedule', request,
      (state, ack) => state.schedule && (state.schedule.classVerified === true || ack?.scheduleId === state.schedule.id)
        && { scheduleId: state.schedule.id },
      state => !state.settings.staffPayment && !state.schedule);
  if (scheduled.waiting) return scheduled;
  const ready = await apply('staff_payment.enable', 'enable', { ...request, scheduleId: scheduled.scheduleId },
    state => state.settings.staffPayment && state.schedule?.id === scheduled.scheduleId
      && { enabled: true, scheduleId: scheduled.scheduleId },
    state => !state.settings.staffPayment && state.schedule?.id === scheduled.scheduleId);
  if (ready.waiting) return ready;
  const last = await native.read();
  requireCondition(matchesBase(last) && last.settings.staffPayment && last.schedule?.id === ready.scheduleId
    && ready.enabled === true && ready.scheduleId === scheduled.scheduleId, failure);
  const proof = { manifestHash, deploymentId: staged.id, buildId: staged.buildId, salesforceFingerprint: layout,
    orgId: last.orgId, actorId: last.actorId, scheduleId: last.schedule.id, hourlyJobVerified: true,
    flagVerified: true, reporterGetVerified: true, reporterUnauthenticatedGetDenied: true, businessWrites: 0 };
  if (!saved('staff_payment.cutover_verified')) await journal.append('staff_payment.cutover_verified', proof);
  else requireCondition(canonical(saved('staff_payment.cutover_verified').data) === canonical(proof), failure);
  return proof;
}
