import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMPANY_FX_RANGE_ROUTES, companyFxRangeRouteEnabled, createCompanyFxRateRange,
  loadCompanyFxRateRangeForDate, loadCompanyFxRangeSuggestions, loadCompanyFxWarningThreshold,
  prepareCompanyFxRateRangeApproval, saveCompanyFxWarningThreshold,
} from '../api/_companyFxRangeAdmin.js';
import { runWithDeploymentRequestSafety } from '../api/_deploymentReadOnly.js';
import { registeredHandlerBehavior } from '../api/_handlerPolicyRegistry.js';

const ACTOR = 'd32e2c2b-ec3e-4b67-97f5-70dfe45e72bb';
const ID = '4f22fd84-b522-4c80-9d45-33a948c60bde';
const INPUT = {
  id: ID, pair: 'EUR/USD', rate: '1.010000', effectiveFrom: '2026-11-30',
  effectiveTo: '2026-12-05', reason: '  Treasury rate confirmation.  ',
};

function fixture({ insertError, existing, cover = [], racedRow } = {}) {
  const calls = [];
  let saved;
  let threshold;
  let reference = { pair: 'EUR/USD', status: 'available', observationDate: '2026-11-27', rate: '1.000000' };
  const client = {
    from(table) {
      if (table === 'company_fx_warning_thresholds') {
        let change;
        const settings = {
          select() { return settings; },
          order(column, options) {
            assert.equal(column, 'revision');
            assert.equal(options.ascending, false);
            return settings;
          },
          limit(limit) { assert.equal(limit, 1); return settings; },
          maybeSingle() { return { data: threshold ?? null }; },
          insert(row) { calls.push(['thresholdInsert', row]); change = row; return settings; },
          single() {
            if (change.previous_revision !== (threshold?.revision ?? null)) return { error: { code: 'PT409' } };
            threshold = { ...change, revision: (threshold?.revision ?? 0) + 1, changed_at: '2026-11-30T01:00:00Z' };
            return { data: threshold };
          },
        };
        return settings;
      }
      assert.equal(table, 'company_fx_rate_ranges');
      let inserted;
      const query = {
        select(fields) { assert.match(fields, /warning_triggered/); return query; },
        eq(column, value) { calls.push(['eq', column, value]); return query; },
        lte(column, value) { calls.push(['lte', column, value]); return query; },
        gte(column, value) { calls.push(['gte', column, value]); return query; },
        limit(limit) { calls.push(['limit', limit]); return { data: cover }; },
        maybeSingle() { return { data: saved ?? existing ?? null }; },
        insert(row) {
          calls.push(['insert', row]);
          inserted = row;
          return query;
        },
        single() {
          if (insertError) {
            saved = racedRow;
            return { error: { code: insertError } };
          }
          saved = {
            ...inserted, rate: Number(inserted.rate), warning_threshold_percent: Number(inserted.warning_threshold_percent),
            approved_at: '2026-11-30T01:02:03.000Z', warning_triggered: inserted.reference_status === 'available',
            variance_percent: inserted.reference_rate ? 1 : null,
          };
          return { data: saved };
        },
      };
      return query;
    },
  };
  const context = { client, profile: { id: ACTOR, active: true } };
  const dependencies = {
    async authorize(actualClient, profile, capability) {
      assert.equal(actualClient, client);
      assert.equal(profile, context.profile);
      assert.equal(capability, 'financial_report_settings_manage');
      calls.push(['authorize']);
    },
    async fetchBenchmarks() {
      calls.push(['benchmark']);
      return { source: 'ECB', requestedDate: '2026-11-30', benchmarks: { 'EUR/USD': reference } };
    },
  };
  return { client, context, dependencies, calls, setReference: value => { reference = value; }, saved: () => saved };
}

async function reviewed(f, input = INPUT, dependencies = f.dependencies) {
  return prepareCompanyFxRateRangeApproval(f.context, input, dependencies);
}

test('preview binds the exact intent and shows a warning before an explicit approval is saved', async () => {
  const f = fixture();
  const preview = await reviewed(f);
  assert.equal(preview.intent.id, ID);
  assert.equal(preview.intent.rate, '1.01');
  assert.deepEqual(preview.reference, { status: 'available', observationDate: '2026-11-27', rate: '1', thresholdPercent: '0.5', thresholdRevision: 0 });
  assert.deepEqual(preview.comparison, { warning: true, differencePercent: '1.000000', thresholdPercent: '0.5' });
  assert.deepEqual(f.calls, [['authorize'], ['benchmark']]);
  const result = await createCompanyFxRateRange(f.context, { ...INPUT, reviewFingerprint: preview.reviewFingerprint }, f.dependencies);
  assert.equal(result.replayed, false);
  assert.equal(result.rateRange.approvedAt, '2026-11-30T01:02:03.000Z');
  assert.equal(result.rateRange.warning, true);
  assert.deepEqual(f.calls.at(-1), ['insert', {
    id: ID, pair: 'EUR/USD', rate: '1.01', effective_from: '2026-11-30', effective_to: '2026-12-05',
    actor_user_id: ACTOR, reason: 'Treasury rate confirmation.', reference_status: 'available',
    reference_date: '2026-11-27', reference_rate: '1', warning_threshold_percent: '0.5', warning_threshold_revision: null,
  }]);
});

test('a preview binds a generated ID and rejects substituting a different approval ID', async () => {
  const f = fixture();
  const { id, ...input } = INPUT;
  const preview = await reviewed(f, input);
  assert.match(preview.intent.id, /^[0-9a-f-]{36}$/);
  const approval = { ...input, reviewFingerprint: preview.reviewFingerprint };
  const required = { status: 409, code: 'COMPANY_FX_REVIEW_CHANGED' };
  await assert.rejects(createCompanyFxRateRange(f.context, { ...approval, id }, f.dependencies), required);
  await assert.rejects(createCompanyFxRateRange(f.context, approval, f.dependencies), required);
  const result = await createCompanyFxRateRange(f.context, { ...approval, id: preview.intent.id }, f.dependencies);
  assert.equal(result.rateRange.id, preview.intent.id);
});

test('guard and capability checks deny approvals before provider or database work', async () => {
  const f = fixture();
  await assert.rejects(runWithDeploymentRequestSafety({ headers: { host: 'preview.test' } },
    () => createCompanyFxRateRange(f.context, INPUT, f.dependencies), { VERCEL_ENV: 'preview' }),
  { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' });
  await assert.rejects(createCompanyFxRateRange(f.context, INPUT, { ...f.dependencies, authorize: async () => false }),
    { status: 403, code: 'COMPANY_FX_APPROVAL_DENIED' });
  await assert.rejects(reviewed(f, INPUT, {}), { status: 403, code: 'COMPANY_FX_APPROVAL_DENIED' });
  assert.deepEqual(f.calls, []);
});

test('input is bounded to the explicit approval fields and validates rate, reason and dates', async () => {
  const f = fixture();
  for (const key of ['actorUserId', 'warningThresholdPercent', 'approvedAt', 'referenceRate']) {
    await assert.rejects(reviewed(f, { ...INPUT, [key]: 'override' }), { code: 'COMPANY_FX_APPROVAL_INPUT_INVALID' });
  }
  for (const [overrides, code] of [
    [{ pair: 'USD/EUR' }, 'COMPANY_FX_PAIR_INVALID'],
    [{ rate: '1.0000001' }, 'COMPANY_FX_RATE_INVALID'],
    [{ rate: '100.000001' }, 'COMPANY_FX_RATE_INVALID'],
    [{ rate: '0.0' }, 'COMPANY_FX_RATE_INVALID'],
    [{ effectiveFrom: '2026-11-31' }, 'COMPANY_FX_DATE_INVALID'],
    [{ effectiveFrom: '2026-12-06' }, 'COMPANY_FX_RANGE_INVALID'],
    [{ reason: '   abc ' }, 'COMPANY_FX_REASON_INVALID'],
    [{ id: 'fake' }, 'COMPANY_FX_APPROVAL_ID_INVALID'],
  ]) {
    await assert.rejects(reviewed(f, { ...INPUT, ...overrides }), { status: 400, code });
  }
  assert.ok(f.calls.every(([type]) => type === 'authorize'));
});

test('revision of entered rate, benchmark or policy invalidates review before insert', async () => {
  const f = fixture();
  const preview = await reviewed(f);
  const changed = { status: 409, code: 'COMPANY_FX_REVIEW_CHANGED' };
  const approval = { ...INPUT, reviewFingerprint: preview.reviewFingerprint };
  await assert.rejects(createCompanyFxRateRange(f.context, INPUT, f.dependencies), changed);
  await assert.rejects(createCompanyFxRateRange(f.context, { ...approval, rate: '1.015' }, f.dependencies), changed);
  await assert.rejects(createCompanyFxRateRange(f.context, approval, { ...f.dependencies, loadThreshold: () => ({ thresholdPercent: '1', revision: 1 }) }), changed);
  await assert.rejects(createCompanyFxRateRange(f.context, approval, { ...f.dependencies, loadThreshold: () => ({ thresholdPercent: '0.5', revision: 2 }) }), changed);
  f.setReference({ ...preview.reference, pair: 'EUR/USD', rate: '1.001000' });
  await assert.rejects(createCompanyFxRateRange(f.context, approval, f.dependencies), changed);
  assert.equal(f.calls.some(([type]) => type === 'insert'), false);
});

test('unavailable and stale evidence are distinct, fingerprinted, and do not trigger a warning', async () => {
  const f = fixture();
  f.setReference({ pair: 'EUR/USD', status: 'stale', observationDate: '2026-11-23', rate: '1.000000' });
  const stale = await reviewed(f);
  assert.equal(stale.reference.status, 'stale');
  assert.equal(stale.reference.rate, '1');
  assert.equal(stale.comparison.warning, false);
  f.setReference({ pair: 'EUR/USD', status: 'unavailable' });
  const unknown = await reviewed(f);
  assert.notEqual(unknown.reviewFingerprint, stale.reviewFingerprint);
  assert.deepEqual(unknown.reference, { status: 'unavailable', observationDate: null, rate: null, thresholdPercent: '0.5', thresholdRevision: 0 });
  const result = await createCompanyFxRateRange(f.context, { ...INPUT, reviewFingerprint: unknown.reviewFingerprint }, f.dependencies);
  assert.equal(result.rateRange.reference.status, 'unavailable');
  assert.equal(result.rateRange.warning, false);
});

test('idempotent replay checks actor, exact intent and original review before another benchmark fetch', async () => {
  const f = fixture();
  const preview = await reviewed(f);
  const approval = { ...INPUT, reviewFingerprint: preview.reviewFingerprint };
  const { rateRange } = await createCompanyFxRateRange(f.context, approval, f.dependencies);
  f.setReference({ pair: 'EUR/USD', status: 'unavailable' });
  const replay = await createCompanyFxRateRange(f.context, { ...approval, rate: '1.01' }, f.dependencies);
  assert.deepEqual(replay, { rateRange, replayed: true });
  const conflict = { status: 409, code: 'COMPANY_FX_APPROVAL_ID_CONFLICT' };
  await assert.rejects(createCompanyFxRateRange(f.context, { ...approval, reason: 'Another reason' }, f.dependencies), conflict);
  await assert.rejects(createCompanyFxRateRange(f.context, { ...approval, reviewFingerprint: '0'.repeat(64) }, f.dependencies), conflict);
  f.context.profile.id = '5d796b27-813c-4a3f-a0a0-58879c60c462';
  await assert.rejects(createCompanyFxRateRange(f.context, approval, f.dependencies), conflict);
  assert.equal(f.calls.filter(([type]) => type === 'benchmark').length, 2);
  assert.equal(f.calls.filter(([type]) => type === 'insert').length, 1);
});

test('small configured thresholds survive database numeric readback and exact approval replay', async () => {
  const f = fixture();
  const dependencies = { ...f.dependencies, loadThreshold: () => ({ thresholdPercent: 1e-7, revision: 1 }) };
  const { reviewFingerprint, reference } = await reviewed(f, INPUT, dependencies);
  assert.equal(reference.thresholdPercent, '0.0000001');
  const approval = { ...INPUT, reviewFingerprint };
  const { rateRange } = await createCompanyFxRateRange(f.context, approval, dependencies);
  assert.equal(rateRange.reference.thresholdPercent, reference.thresholdPercent);
  assert.deepEqual(await createCompanyFxRateRange(f.context, approval, dependencies), { rateRange, replayed: true });
});

test('concurrent duplicate attempts read back only the exact saved approval and distinguish overlaps', async () => {
  const first = fixture();
  const preview = await reviewed(first);
  const input = { ...INPUT, reviewFingerprint: preview.reviewFingerprint };
  const { rateRange } = await createCompanyFxRateRange(first.context, input, first.dependencies);
  for (const insertError of ['23505', '23P01']) {
    const f = fixture({ insertError, racedRow: first.saved() });
    assert.deepEqual(await createCompanyFxRateRange(f.context, input, f.dependencies), { rateRange, replayed: true });
    assert.equal(f.calls.filter(([type]) => type === 'eq').length, 2);
  }
  const overlap = fixture({ insertError: '23P01' });
  await assert.rejects(createCompanyFxRateRange(overlap.context, input, overlap.dependencies),
    { status: 409, code: 'COMPANY_FX_RANGE_OVERLAP' });
});

test('covering rate read uses both inclusive bounds and rejects ambiguous results', async () => {
  const f = fixture();
  const preview = await reviewed(f);
  const { rateRange } = await createCompanyFxRateRange(f.context, { ...INPUT, reviewFingerprint: preview.reviewFingerprint }, f.dependencies);
  const read = fixture({ cover: [f.saved()] });
  const request = { pair: INPUT.pair, date: INPUT.effectiveTo };
  assert.deepEqual(await loadCompanyFxRateRangeForDate(read.client, request), rateRange);
  assert.deepEqual(read.calls, [
    ['eq', 'pair', 'EUR/USD'], ['lte', 'effective_from', '2026-12-05'], ['gte', 'effective_to', '2026-12-05'], ['limit', 2],
  ]);
  assert.equal(await loadCompanyFxRateRangeForDate(fixture().client, request), null);
  await assert.rejects(loadCompanyFxRateRangeForDate(fixture({ cover: [f.saved(), f.saved()] }).client, request),
    { status: 503, code: 'COMPANY_FX_RANGE_READ_FAILED' });
});

test('suggestions require Finance access and the threshold is versioned with an explicit fallback', async () => {
  const f = fixture();
  const original = await loadCompanyFxWarningThreshold(f.client);
  assert.deepEqual(original, { revision: 0, previousRevision: null, thresholdPercent: '0.5', actorUserId: null, changedAt: null });
  const fallback = await loadCompanyFxRangeSuggestions(f.context, f.dependencies);
  assert.equal(fallback.market.benchmarks['EUR/USD'].rate, '1.000000');
  assert.equal(fallback.threshold.revision, 0);
  const { threshold } = await saveCompanyFxWarningThreshold(f.context, { thresholdPercent: 0, expectedRevision: 0 }, f.dependencies);
  assert.deepEqual(threshold, { revision: 1, previousRevision: 0, thresholdPercent: '0', actorUserId: ACTOR, changedAt: '2026-11-30T01:00:00Z' });
  assert.equal((await loadCompanyFxRangeSuggestions(f.context, f.dependencies)).threshold.thresholdPercent, '0');
  await assert.rejects(saveCompanyFxWarningThreshold(f.context, { thresholdPercent: 100, expectedRevision: 0 }, f.dependencies),
    { status: 409, code: 'COMPANY_FX_WARNING_POLICY_CHANGED' });
  await assert.rejects(saveCompanyFxWarningThreshold(f.context, { thresholdPercent: 101, expectedRevision: 1 }, f.dependencies),
    { status: 400, code: 'COMPANY_FX_WARNING_POLICY_INVALID' });
  await assert.rejects(loadCompanyFxRangeSuggestions(f.context, { ...f.dependencies, authorize: () => false }),
    { status: 403, code: 'COMPANY_FX_APPROVAL_DENIED' });
  const scoped = run => runWithDeploymentRequestSafety({ headers: { host: 'preview.test' } }, run, { VERCEL_ENV: 'preview' });
  await assert.rejects(scoped(() => loadCompanyFxRangeSuggestions(f.context, f.dependencies)), { code: 'FCOS_DEPLOYMENT_READ_ONLY' });
  await assert.rejects(scoped(() => saveCompanyFxWarningThreshold(f.context, {}, f.dependencies)), { code: 'FCOS_DEPLOYMENT_READ_ONLY' });
  await assert.rejects(scoped(() => reviewed(f)), { code: 'FCOS_DEPLOYMENT_READ_ONLY' });
});

test('route flag defaults off and handler policies block external FX reads on staging', () => {
  const externalRoutes = ['companyFxRangeSuggestions', 'companyFxRangePreview', 'companyFxRangeApprove'];
  const mutationRoutes = ['companyFxRangeApprove', 'companyFxRangeThresholdSave'];
  for (const name of COMPANY_FX_RANGE_ROUTES) {
    assert.equal(companyFxRangeRouteEnabled(name, {}), false);
    assert.equal(companyFxRangeRouteEnabled(name, { FCOS_ENABLE_TRADE_FX_RANGES: 'true' }), true);
    const policy = registeredHandlerBehavior(name);
    assert.equal(policy.capability, 'financial_report_settings_manage');
    assert.equal(policy.externalAction, externalRoutes.includes(name));
    assert.equal(policy.mutation, mutationRoutes.includes(name));
  }
  assert.equal(companyFxRangeRouteEnabled('companyFxHistoryGet', {}), true);
  assert.equal(companyFxRangeRouteEnabled('companyFxHistorySave', {}), true);
});
