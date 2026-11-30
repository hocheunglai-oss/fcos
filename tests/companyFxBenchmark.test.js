import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCompanyFxBenchmark, fetchCompanyFxBenchmarks } from '../api/_companyFxBenchmark.js';

const now = () => new Date('2026-11-29T17:00:00.000Z');
const csv = (...rows) => [
  'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE',
  ...rows.map(([currency, date, value]) => `EXR.D.${currency}.EUR.SP00.A,D,${currency},EUR,SP00,A,${date},${value}`),
].join('\r\n');
const load = (payload, options = {}) => fetchCompanyFxBenchmarks({
  fetchImpl: async () => new Response(payload), now, ...options,
});

test('requests the fixed credential-free ECB series through the current Hong Kong date', async () => {
  const payload = csv(['USD', '2026-11-27', '1.0957'], ['HKD', '2026-11-27', '8.5774']);
  const result = await load(payload, {
    async fetchImpl(url, options) {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://data-api.ecb.europa.eu');
      assert.equal(parsed.pathname, '/service/data/EXR/D.USD+HKD.EUR.SP00.A');
      assert.equal(parsed.searchParams.get('endPeriod'), '2026-11-30');
      assert.equal(parsed.searchParams.get('format'), 'csvdata');
      assert.equal(parsed.searchParams.get('lastNObservations'), '8');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return new Response(payload);
    },
  });
  assert.equal(result.source, 'ECB');
  assert.equal(result.requestedDate, '2026-11-30');
  assert.equal(result.fetchedAt, '2026-11-29T17:00:00.000Z');
  assert.deepEqual(result.benchmarks['EUR/USD'], {
    pair: 'EUR/USD', status: 'available', rate: '1.095700', ageDays: 3, observationDate: '2026-11-27',
    calculation: 'direct', observations: [{ seriesKey: 'D.USD.EUR.SP00.A', value: '1.0957' }],
  });
  assert.deepEqual(result.benchmarks['USD/HKD'], {
    pair: 'USD/HKD', status: 'available', rate: '7.828238', ageDays: 3, observationDate: '2026-11-27',
    calculation: 'derived_cross', observations: [
      { seriesKey: 'D.USD.EUR.SP00.A', value: '1.0957' },
      { seriesKey: 'D.HKD.EUR.SP00.A', value: '8.5774' },
    ],
  });
});

test('USD/HKD uses observations from the same date and excludes later or unpublished rows', async () => {
  const result = await load(csv(
    ['USD', '2026-12-01', '1.09'],
    ['HKD', '2026-12-01', '8.14'],
    ['USD', '2026-11-30', '1.1250'],
    ['HKD', '2026-11-30', ''],
    ['USD', '2026-11-27', '1.1000'],
    ['HKD', '2026-11-27', '8.5800'],
  ), { date: '2026-11-30' });
  assert.equal(result.benchmarks['EUR/USD'].observationDate, '2026-11-30');
  assert.equal(result.benchmarks['EUR/USD'].rate, '1.125000');
  assert.equal(result.benchmarks['USD/HKD'].observationDate, '2026-11-27');
  assert.equal(result.benchmarks['USD/HKD'].rate, '7.800000');
});

test('stale values retain evidence and an unpublished cross stays unavailable', async () => {
  const result = await load(csv(
    ['USD', '2026-11-25', '1.1000'],
    ['HKD', '2026-11-26', '8.6000'],
  ));
  const direct = result.benchmarks['EUR/USD'];
  assert.equal(direct.status, 'stale');
  assert.equal(direct.ageDays, 5);
  assert.equal(direct.rate, '1.100000');
  assert.equal(compareCompanyFxBenchmark({ enteredRate: '1.3', benchmark: direct }).differencePercent, null);
  assert.deepEqual(result.benchmarks['USD/HKD'], {
    pair: 'USD/HKD', status: 'unavailable', reason: 'no_observation', rate: null, observationDate: null,
  });
  const fourDays = await load(csv(['USD', '2026-11-26', '1.1000']));
  assert.equal(fourDays.benchmarks['EUR/USD'].status, 'available');
  const shortened = await load(csv(['USD', '2026-11-26', '1.1000']), { maxAgeDays: 3 });
  assert.equal(shortened.benchmarks['EUR/USD'].status, 'stale');
});

test('malformed CSV and provider failures have distinct unavailable reasons', async () => {
  for (const payload of [
    'VALUE\n1.05',
    csv(['USD', '2026-11-31', '1.1000']),
    csv(['USD', '2026-11-27', '0']),
    csv(['USD', '2026-11-27', '1.1000'], ['USD', '2026-11-27', '1.1000']),
  ]) {
    const result = await load(payload);
    assert.equal(result.benchmarks['EUR/USD'].reason, 'malformed_data');
  }
  const providerError = await load(null, { fetchImpl: async () => new Response(null, { status: 503 }) });
  assert.equal(providerError.benchmarks['USD/HKD'].reason, 'provider_error');
  const noData = await load(null, { fetchImpl: async () => new Response(null, { status: 404 }) });
  assert.equal(noData.benchmarks['USD/HKD'].reason, 'no_observation');
  const noRows = await load(csv());
  assert.equal(noRows.benchmarks['EUR/USD'].reason, 'no_observation');
  await assert.rejects(load(csv(), { date: '2026-11-31' }), TypeError);
});

test('timeout covers both fetch and a stalled response body', async () => {
  const wait = () => new Promise(() => {});
  for (const bodyStarted of [false, true]) {
    let signal;
    const result = await load(null, {
      timeoutMs: 5,
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        return bodyStarted ? { ok: true, text: wait } : wait();
      },
    });
    assert.equal(result.benchmarks['EUR/USD'].reason, 'timeout');
    assert.equal(result.benchmarks['USD/HKD'].reason, 'timeout');
    assert.equal(signal.aborted, true);
  }
});

test('rate warnings compare each pair against the shown value with an exact strict threshold', () => {
  for (const { pair, rate, exact, above, below, low, lowBeyond } of [
    { pair: 'EUR/USD', rate: '1.000000', exact: '1.005', above: '1.005000000001', below: '1.004999999999', low: '0.995', lowBeyond: '0.994999999999' },
    { pair: 'USD/HKD', rate: '7.800000', exact: '7.839', above: '7.839000000001', below: '7.838999999999', low: '7.761', lowBeyond: '7.760999999999' },
  ]) {
    const benchmark = { status: 'available', pair, rate };
    const compare = (enteredRate, thresholdPercent) => compareCompanyFxBenchmark({ enteredRate, benchmark, thresholdPercent });
    assert.deepEqual(compare(exact), { warning: false, differencePercent: '0.500000', thresholdPercent: '0.5' });
    assert.equal(compare(above).warning, true);
    assert.equal(compare(below).warning, false);
    assert.equal(compare(low).warning, false);
    assert.equal(compare(lowBeyond).warning, true);
    assert.equal(compare(above, '1').warning, false);
    assert.equal(compare(rate, '0').warning, false);
    assert.equal(compare(above, '0').warning, true);
    assert.equal(compare('0').differencePercent, null);
  }
});
