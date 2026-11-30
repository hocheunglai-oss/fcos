const ECB_ENDPOINT = 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD+HKD.EUR.SP00.A';
const DAY_MS = 86_400_000;
const RATE_SCALE = 6;
const PAIRS = ['EUR/USD', 'USD/HKD'];
const hkCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const DEFAULT_COMPANY_FX_BENCHMARK_THRESHOLD_PERCENT = '0.5';

function calendarDay(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value ? +parsed : null;
}

function decimal(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(\d{1,18})(?:\.(\d{1,12}))?$/.exec(String(value).trim());
  if (!match) return null;
  const [, whole, fraction = ''] = match;
  return { numerator: BigInt(whole + fraction), denominator: 10n ** BigInt(fraction.length) };
}

// Display rates and percentage differences at six places, with ties rounded up.
function roundedText(numerator, denominator, scale = RATE_SCALE) {
  const units = numerator * 10n ** BigInt(scale);
  const rounded = units / denominator + (units % denominator * 2n >= denominator ? 1n : 0n);
  const digits = rounded.toString().padStart(scale + 1, '0');
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

function csvFields(line) {
  const matches = [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^",]*)/g)];
  if (matches.map(([field]) => field).join('') !== line) throw new Error('Invalid ECB CSV row.');
  return matches.map(([, field]) => field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field);
}

function observationsFromCsv(csv, requestedDate) {
  if (typeof csv !== 'string' || csv.length > 65_536) throw new Error('Invalid ECB CSV response.');
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const columns = csvFields(header);
  const required = ['CURRENCY', 'TIME_PERIOD', 'OBS_VALUE'];
  if (required.some(column => columns.indexOf(column) < 0 || columns.indexOf(column) !== columns.lastIndexOf(column))) {
    throw new Error('Required ECB CSV columns are missing or repeated.');
  }
  const [currencyIndex, dateIndex, valueIndex] = required.map(column => columns.indexOf(column));
  const seriesIndex = columns.indexOf('KEY');
  const observations = { USD: new Map(), HKD: new Map() };
  for (const line of lines) {
    if (!line.trim()) continue;
    const fields = csvFields(line);
    const currency = fields[currencyIndex];
    const observationDate = fields[dateIndex];
    const value = fields[valueIndex];
    const seriesKey = `D.${currency}.EUR.SP00.A`;
    if (fields.length !== columns.length || !Object.hasOwn(observations, currency)
        || calendarDay(observationDate) === null || (seriesIndex >= 0 && fields[seriesIndex] !== `EXR.${seriesKey}`)) {
      throw new Error('Invalid ECB observation identity.');
    }
    if (observationDate > requestedDate || value === '') continue;
    const rate = decimal(value);
    if (!rate || rate.numerator === 0n || observations[currency].has(observationDate)) {
      throw new Error('Invalid or repeated ECB observation value.');
    }
    observations[currency].set(observationDate, { seriesKey, value, ...rate });
  }
  return observations;
}

function unavailable(pair, reason) {
  return { pair, status: 'unavailable', reason, rate: null, observationDate: null };
}

function buildBenchmark(pair, observations, requestedDate, maxAgeDays) {
  const derived = pair === 'USD/HKD';
  const observationDate = [...observations.USD.keys()].sort().reverse()
    .find(day => !derived || observations.HKD.has(day));
  if (!observationDate) return unavailable(pair, 'no_observation');

  const usd = observations.USD.get(observationDate);
  const hkd = derived ? observations.HKD.get(observationDate) : null;
  const ageDays = (calendarDay(requestedDate) - calendarDay(observationDate)) / DAY_MS;
  const rate = hkd
    ? roundedText(hkd.numerator * usd.denominator, hkd.denominator * usd.numerator)
    : roundedText(usd.numerator, usd.denominator);
  if (!decimal(rate)?.numerator) return unavailable(pair, 'malformed_data');
  return {
    pair, status: ageDays > maxAgeDays ? 'stale' : 'available', rate, observationDate, ageDays,
    calculation: derived ? 'derived_cross' : 'direct',
    observations: (hkd ? [usd, hkd] : [usd]).map(({ seriesKey, value }) => ({ seriesKey, value })),
  };
}

export async function fetchCompanyFxBenchmarks({
  date,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  timeoutMs = 8000,
  maxAgeDays = 4,
} = {}) {
  const asOf = new Date(now());
  const requestedDate = date ?? hkCalendar.format(asOf);
  if (calendarDay(requestedDate) === null || !Number.isInteger(maxAgeDays) || maxAgeDays < 0
      || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new TypeError('Invalid company FX benchmark request.');
  }
  const url = `${ECB_ENDPOINT}?format=csvdata&lastNObservations=8&endPeriod=${requestedDate}&detail=dataonly`;
  const respond = benchmarks => ({
    requestedDate, fetchedAt: new Date(now()).toISOString(), source: 'ECB', sourceUrl: url, benchmarks,
  });
  const allUnavailable = reason => respond(Object.fromEntries(PAIRS.map(pair => [pair, unavailable(pair, reason)])));
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('ECB request timed out.'));
    }, timeoutMs);
  });
  let csv;
  try {
    const response = await Promise.race([
      fetchImpl(url, { signal: controller.signal, credentials: 'omit', redirect: 'error' }), timeout,
    ]);
    if (response.status === 404 || response.status === 204) return allUnavailable('no_observation');
    if (!response.ok) return allUnavailable('provider_error');
    csv = await Promise.race([response.text(), timeout]);
  } catch {
    return allUnavailable(controller.signal.aborted ? 'timeout' : 'provider_error');
  } finally {
    clearTimeout(timer);
  }

  let observations;
  try {
    observations = observationsFromCsv(csv, requestedDate);
  } catch {
    return allUnavailable('malformed_data');
  }
  return respond(Object.fromEntries(PAIRS.map(pair => [pair, buildBenchmark(pair, observations, requestedDate, maxAgeDays)])));
}

export function compareCompanyFxBenchmark({
  enteredRate, benchmark, thresholdPercent = DEFAULT_COMPANY_FX_BENCHMARK_THRESHOLD_PERCENT,
} = {}) {
  const threshold = decimal(thresholdPercent);
  if (!threshold) throw new TypeError('Invalid company FX benchmark warning threshold.');
  const uncomparable = { warning: false, differencePercent: null, thresholdPercent: String(thresholdPercent) };
  if (benchmark?.status !== 'available' || !PAIRS.includes(benchmark.pair)) return uncomparable;

  const entered = decimal(enteredRate);
  const shown = decimal(benchmark.rate);
  if (!entered?.numerator || !shown?.numerator) return uncomparable;
  const enteredUnits = entered.numerator * shown.denominator;
  const shownUnits = shown.numerator * entered.denominator;
  const difference = enteredUnits > shownUnits ? enteredUnits - shownUnits : shownUnits - enteredUnits;
  // Compare exact cross-products against the displayed recommendation, before rounding the percentage for display.
  const percentNumerator = difference * 100n;
  return {
    ...uncomparable,
    warning: percentNumerator * threshold.denominator > shownUnits * threshold.numerator,
    differencePercent: roundedText(percentNumerator, shownUnits),
  };
}
