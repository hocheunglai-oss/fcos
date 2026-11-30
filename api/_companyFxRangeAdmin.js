import { createHash, randomUUID } from 'node:crypto';
import {
  compareCompanyFxBenchmark, DEFAULT_COMPANY_FX_BENCHMARK_THRESHOLD_PERCENT, fetchCompanyFxBenchmarks,
} from './_companyFxBenchmark.js';
import { hkCompanyFxMidnight } from './_companyFxRates.js';
import { requireDeploymentMutationAllowed } from './_deploymentReadOnly.js';

const TABLE = 'company_fx_rate_ranges';
const THRESHOLD_TABLE = 'company_fx_warning_thresholds';
const CAPABILITY = 'financial_report_settings_manage';
const SELECT_FIELDS = 'id,pair,rate,effective_from,effective_to,actor_user_id,reason,approved_at,reference_status,reference_date,reference_rate,warning_threshold_percent,warning_threshold_revision,variance_percent,warning_triggered';
const THRESHOLD_FIELDS = 'revision,previous_revision,threshold_percent,actor_user_id,changed_at';
const INTENT_FIELDS = ['id', 'pair', 'rate', 'effectiveFrom', 'effectiveTo', 'reason'];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const DENIED = 'Finance settings management permission is required to approve company FX rates.';
const REVIEW_CHANGED = 'Review the current rate comparison before approving this range.';

// Server-only rollout gate for the new finance range routes. Existing FX APIs remain independent.
export const COMPANY_FX_RANGE_ROUTES = Object.freeze([
  'companyFxRangeSuggestions', 'companyFxRangePreview', 'companyFxRangeApprove',
  'companyFxRangeForDate', 'companyFxRangeThresholdSave',
]);

export function companyFxRangeRouteEnabled(name, env = process.env) {
  return !COMPANY_FX_RANGE_ROUTES.includes(name) || env.FCOS_ENABLE_TRADE_FX_RANGES === 'true';
}

function rangeError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function validPair(pair) {
  if (pair !== 'EUR/USD' && pair !== 'USD/HKD') {
    throw rangeError(400, 'COMPANY_FX_PAIR_INVALID', 'Choose EUR/USD or USD/HKD.');
  }
  return pair;
}

function normalizedDecimal(value, maxScale, allowZero = false) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let text = String(value).trim();
  if (typeof value === 'number' && /e/i.test(text) && Number.isFinite(value)) {
    text = value.toFixed(maxScale);
    if (Number(text) !== value) return null;
  }
  const match = /^(\d{1,3})(?:\.(\d{1,12}))?$/.exec(text);
  if (!match) return null;
  const [, digits, fraction = ''] = match;
  const whole = Number(digits);
  const significant = fraction.replace(/0+$/, '');
  if (fraction.length > maxScale || whole > 100 || (whole === 100 && significant)
      || (!allowZero && whole === 0 && !significant)) return null;
  return significant ? `${whole}.${significant}` : String(whole);
}

function validHongKongDate(date) {
  if (typeof date !== 'string' || date !== date.trim()) {
    throw rangeError(400, 'COMPANY_FX_DATE_INVALID', 'Use an ISO Hong Kong calendar date.');
  }
  hkCompanyFxMidnight(date);
  return date;
}

async function requireApprover(context, authorize) {
  if (context?.profile?.active !== true || typeof context.profile.id !== 'string'
      || !UUID.test(context.profile.id) || typeof authorize !== 'function') {
    throw rangeError(403, 'COMPANY_FX_APPROVAL_DENIED', DENIED);
  }
  if (await authorize(context.client, context.profile, CAPABILITY, DENIED) === false) {
    throw rangeError(403, 'COMPANY_FX_APPROVAL_DENIED', DENIED);
  }
  return context.profile.id.toLowerCase();
}

function approvalIntent(input, actorUserId, acceptsReview) {
  const allowedFields = acceptsReview ? [...INTENT_FIELDS, 'reviewFingerprint'] : INTENT_FIELDS;
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !allowedFields.includes(key))) {
    throw rangeError(400, 'COMPANY_FX_APPROVAL_INPUT_INVALID', 'Submit only the rate, dates, reason and approval identifiers.');
  }
  if (input.id !== undefined && (typeof input.id !== 'string' || !UUID.test(input.id))) {
    throw rangeError(400, 'COMPANY_FX_APPROVAL_ID_INVALID', 'Use a UUID for the FX approval ID.');
  }
  const pair = validPair(input.pair);
  const rate = normalizedDecimal(input.rate, 6);
  if (!rate) throw rangeError(400, 'COMPANY_FX_RATE_INVALID', 'Enter a rate above zero and at most 100 with up to six decimal places.');
  const effectiveFrom = validHongKongDate(input.effectiveFrom);
  const effectiveTo = validHongKongDate(input.effectiveTo);
  if (effectiveFrom > effectiveTo) {
    throw rangeError(400, 'COMPANY_FX_RANGE_INVALID', 'The effective end date must be on or after the start date.');
  }
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if ([...reason].length < 5 || [...reason].length > 1000 || reason.includes('\0')) {
    throw rangeError(400, 'COMPANY_FX_REASON_INVALID', 'Enter an approval reason between 5 and 1000 characters.');
  }
  return { id: input.id?.toLowerCase() ?? null, pair, rate, effectiveFrom, effectiveTo, actorUserId, reason };
}

function fingerprint({ id, pair, rate, effectiveFrom, effectiveTo, actorUserId, reason }, reference) {
  return createHash('sha256').update(JSON.stringify([
    'company-fx-rate-review-v1', id, actorUserId, pair, rate, effectiveFrom, effectiveTo, reason,
    reference.status, reference.observationDate, reference.rate, reference.thresholdPercent, reference.thresholdRevision,
  ])).digest('hex');
}

function ensureReviewed(actual, expected) {
  if (actual !== expected) {
    throw rangeError(409, 'COMPANY_FX_REVIEW_CHANGED', REVIEW_CHANGED);
  }
}

async function benchmarkReview(context, intent, {
  fetchBenchmarks = fetchCompanyFxBenchmarks,
  loadThreshold = ({ client }) => loadCompanyFxWarningThreshold(client),
} = {}) {
  const { thresholdPercent, revision } = await loadThreshold(context);
  const normalizedThreshold = normalizedDecimal(thresholdPercent, 12, true);
  if (normalizedThreshold === null || !Number.isInteger(revision) || revision < 0) {
    throw rangeError(503, 'COMPANY_FX_WARNING_POLICY_INVALID', 'The FX warning policy is unavailable.');
  }
  const market = await fetchBenchmarks();
  const benchmark = market?.benchmarks?.[intent.pair];
  const reference = {
    status: 'unavailable', observationDate: null, rate: null,
    thresholdPercent: normalizedThreshold, thresholdRevision: revision,
  };
  if (market?.source === 'ECB' && benchmark?.pair === intent.pair
      && (benchmark.status === 'available' || benchmark.status === 'stale')) {
    const rate = normalizedDecimal(benchmark.rate, 6);
    const date = validHongKongDate(benchmark.observationDate);
    if (!rate || date > validHongKongDate(market.requestedDate)) {
      throw rangeError(503, 'COMPANY_FX_BENCHMARK_INVALID', 'The FX benchmark evidence is invalid.');
    }
    Object.assign(reference, { status: benchmark.status, observationDate: date, rate });
  }
  const comparison = compareCompanyFxBenchmark({
    enteredRate: intent.rate, benchmark: { ...reference, pair: intent.pair }, thresholdPercent: normalizedThreshold,
  });
  return { market, reference, comparison, reviewFingerprint: fingerprint(intent, reference) };
}

function serializeRange(row) {
  return {
    id: row.id, pair: row.pair, rate: normalizedDecimal(row.rate, 6),
    effectiveFrom: row.effective_from, effectiveTo: row.effective_to,
    actorUserId: row.actor_user_id, reason: row.reason, approvedAt: row.approved_at,
    reference: {
      status: row.reference_status, observationDate: row.reference_date,
      rate: normalizedDecimal(row.reference_rate, 6),
      thresholdPercent: normalizedDecimal(row.warning_threshold_percent, 12, true),
      thresholdRevision: row.warning_threshold_revision ?? 0,
    },
    variancePercent: row.variance_percent == null ? null : String(row.variance_percent),
    warning: row.warning_triggered,
  };
}

async function loadById(client, id) {
  const { data, error } = await client.from(TABLE).select(SELECT_FIELDS).eq('id', id).maybeSingle();
  if (error) throw rangeError(503, 'COMPANY_FX_APPROVAL_READ_FAILED', 'The existing company FX approval could not be verified.');
  return data ? serializeRange(data) : null;
}

function confirmReplay(intent, reviewFingerprint, approved) {
  const matchingIntent = ['id', 'pair', 'rate', 'effectiveFrom', 'effectiveTo', 'actorUserId', 'reason']
    .every(field => approved[field] === intent[field]);
  if (!matchingIntent || fingerprint(approved, approved.reference) !== reviewFingerprint) {
    throw rangeError(409, 'COMPANY_FX_APPROVAL_ID_CONFLICT', 'This approval ID already belongs to another FX approval.');
  }
  return { rateRange: approved, replayed: true };
}

export async function prepareCompanyFxRateRangeApproval(context, input, dependencies = {}) {
  requireDeploymentMutationAllowed(true);
  const actorUserId = await requireApprover(context, dependencies.authorize);
  const intent = approvalIntent(input, actorUserId, false);
  intent.id ??= randomUUID();
  const review = await benchmarkReview(context, intent, dependencies);
  return { ...review, intent };
}

export async function createCompanyFxRateRange(context, input, dependencies = {}) {
  requireDeploymentMutationAllowed(true);
  const actorUserId = await requireApprover(context, dependencies.authorize);
  const intent = approvalIntent(input, actorUserId, true);
  const { reviewFingerprint } = input;
  if (!intent.id || typeof reviewFingerprint !== 'string' || !FINGERPRINT.test(reviewFingerprint)) {
    throw rangeError(409, 'COMPANY_FX_REVIEW_CHANGED', REVIEW_CHANGED);
  }

  const existing = await loadById(context.client, intent.id);
  if (existing) return confirmReplay(intent, reviewFingerprint, existing);

  const review = await benchmarkReview(context, intent, dependencies);
  ensureReviewed(reviewFingerprint, review.reviewFingerprint);
  const row = {
    id: intent.id, pair: intent.pair, rate: intent.rate, effective_from: intent.effectiveFrom,
    effective_to: intent.effectiveTo, actor_user_id: actorUserId, reason: intent.reason,
    reference_status: review.reference.status, reference_date: review.reference.observationDate,
    reference_rate: review.reference.rate, warning_threshold_percent: review.reference.thresholdPercent,
    warning_threshold_revision: review.reference.thresholdRevision || null,
  };
  const { data, error } = await context.client.from(TABLE).insert(row).select(SELECT_FIELDS).single();
  if (!error && data) return { rateRange: serializeRange(data), replayed: false };
  if (['23505', '23P01', 'PT409'].includes(error?.code)) {
    const saved = await loadById(context.client, intent.id);
    if (saved) return confirmReplay(intent, reviewFingerprint, saved);
    if (error.code === 'PT409') throw rangeError(409, 'COMPANY_FX_REVIEW_CHANGED', REVIEW_CHANGED);
    if (error.code === '23P01') {
      throw rangeError(409, 'COMPANY_FX_RANGE_OVERLAP', 'An approved range already covers part of these dates for this pair.');
    }
    throw rangeError(409, 'COMPANY_FX_APPROVAL_ID_CONFLICT', 'The FX approval ID is already in use.');
  }
  throw rangeError(503, 'COMPANY_FX_APPROVAL_SAVE_FAILED', 'The company FX approval could not be confirmed.');
}

export async function loadCompanyFxRateRangeForDate(client, { pair, date } = {}) {
  const approvalPair = validPair(pair);
  const approvalDate = validHongKongDate(date);
  const { data, error } = await client.from(TABLE).select(SELECT_FIELDS)
    .eq('pair', approvalPair).lte('effective_from', approvalDate).gte('effective_to', approvalDate).limit(2);
  if (error || !Array.isArray(data) || data.length > 1) {
    throw rangeError(503, 'COMPANY_FX_RANGE_READ_FAILED', 'A single approved company FX range could not be verified.');
  }
  return data.length ? serializeRange(data[0]) : null;
}

function serializeThreshold(row) {
  return {
    revision: row.revision, previousRevision: row.previous_revision ?? 0,
    thresholdPercent: normalizedDecimal(row.threshold_percent, 12, true),
    actorUserId: row.actor_user_id, changedAt: row.changed_at,
  };
}

export async function loadCompanyFxWarningThreshold(client) {
  const { data, error } = await client.from(THRESHOLD_TABLE).select(THRESHOLD_FIELDS)
    .order('revision', { ascending: false }).limit(1).maybeSingle();
  if (error) throw rangeError(503, 'COMPANY_FX_WARNING_POLICY_READ_FAILED', 'The company FX warning threshold could not be verified.');
  return data ? serializeThreshold(data) : {
    revision: 0, previousRevision: null, thresholdPercent: DEFAULT_COMPANY_FX_BENCHMARK_THRESHOLD_PERCENT,
    actorUserId: null, changedAt: null,
  };
}

export async function loadCompanyFxRangeSuggestions(context, {
  authorize, fetchBenchmarks = fetchCompanyFxBenchmarks,
} = {}) {
  requireDeploymentMutationAllowed(true);
  await requireApprover(context, authorize);
  const threshold = await loadCompanyFxWarningThreshold(context.client);
  const market = await fetchBenchmarks();
  return { market, threshold };
}

export async function saveCompanyFxWarningThreshold(context, input, { authorize } = {}) {
  requireDeploymentMutationAllowed(true);
  const actorUserId = await requireApprover(context, authorize);
  const thresholdPercent = normalizedDecimal(input?.thresholdPercent, 12, true);
  const expectedRevision = input?.expectedRevision;
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !['thresholdPercent', 'expectedRevision'].includes(key))
      || thresholdPercent === null || !Number.isInteger(expectedRevision) || expectedRevision < 0
      || expectedRevision >= 2_147_483_647) {
    throw rangeError(400, 'COMPANY_FX_WARNING_POLICY_INVALID', 'Enter a threshold from 0 to 100 and the current settings revision.');
  }
  const { data, error } = await context.client.from(THRESHOLD_TABLE).insert({
    previous_revision: expectedRevision || null, threshold_percent: thresholdPercent, actor_user_id: actorUserId,
  }).select(THRESHOLD_FIELDS).single();
  if (error?.code === 'PT409') {
    throw rangeError(409, 'COMPANY_FX_WARNING_POLICY_CHANGED', 'The company FX warning threshold changed. Refresh it before saving.');
  }
  if (error || !data) throw rangeError(503, 'COMPANY_FX_WARNING_POLICY_SAVE_FAILED', 'The company FX warning threshold could not be saved.');
  return { threshold: serializeThreshold(data) };
}
