import { useEffect, useState } from 'react';
import { appClient } from '@/api/appClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/AuthContext';

const DIRECTIONS = { 'EUR/USD': 'USD per EUR', 'USD/HKD': 'HKD per USD' };
const MODULES = ['dashboard', 'buyer_invoices', 'incoming_payments'];
const EMPTY_DRAFT = { pair: 'EUR/USD', rate: '', effectiveFrom: '', effectiveTo: '', reason: '' };
const FEATURE_UNAVAILABLE = new Set([
  'COMPANY_FX_RANGES_DISABLED', 'COMPANY_FX_APPROVAL_DENIED', 'FCOS_DEPLOYMENT_READ_ONLY', 'FCOS_CI_READ_ONLY',
]);

async function invoke(name, body, options = {}) {
  const { data } = await appClient.functions.invoke(name, body, { cache: false, ...options });
  if (data?.error) throw Object.assign(new Error(data.error), { code: data.code });
  return data;
}

function showAuditTime(value) {
  return new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Hong_Kong' });
}

function BenchmarkDetail({ benchmark }) {
  if (!benchmark || benchmark.status === 'unavailable') return <span>ECB reference unavailable</span>;
  return <>
    <span className="font-medium tabular-nums text-foreground">{benchmark.rate}</span>
    <span className="ml-2">{benchmark.observationDate} · ECB{benchmark.calculation === 'derived_cross' ? ' cross rate' : ''}</span>
    {benchmark.status === 'stale' && <span className="ml-2 font-medium text-amber-700 dark:text-amber-400">Stale</span>}
  </>;
}

function TradeFxRangeForm() {
  const [settings, setSettings] = useState(null);
  const [thresholdDraft, setThresholdDraft] = useState('');
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [review, setReview] = useState(null);
  const [checkDate, setCheckDate] = useState('');
  const [lookup, setLookup] = useState(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function refresh(signal) {
    const data = await invoke('companyFxRangeSuggestions', {}, { signal });
    if (signal?.aborted) return;
    if (!data?.market?.benchmarks || !Number.isInteger(data?.threshold?.revision)) {
      throw new Error('Could not verify the trade FX settings.');
    }
    setSettings(data);
    setThresholdDraft(data.threshold.thresholdPercent);
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {
      // This rollout is opt-in. Only expose controls after the protected endpoint confirms access.
    });
    return () => controller.abort();
  }, []);

  async function run(action, perform) {
    if (pending) return;
    setPending(action);
    setError('');
    setNotice('');
    try {
      await perform();
    } catch (failure) {
      if (FEATURE_UNAVAILABLE.has(failure.code)) setSettings(null);
      if (failure.code === 'COMPANY_FX_REVIEW_CHANGED' || failure.code === 'COMPANY_FX_APPROVAL_ID_CONFLICT') setReview(null);
      setError(failure.message || 'The trade FX request could not be completed.');
    } finally {
      setPending('');
    }
  }

  function updateDraft(changes) {
    setDraft(current => ({ ...current, ...changes }));
    setReview(null);
    setError('');
    setNotice('');
    if (changes.pair !== undefined) setLookup(null);
  }

  function requestReview(event) {
    event.preventDefault();
    setReview(null);
    void run('review', async () => {
      const data = await invoke('companyFxRangePreview', draft);
      if (!data?.intent?.id || !data?.reviewFingerprint || !data?.reference || !data?.comparison) {
        throw new Error('Could not verify the FX rate review.');
      }
      setReview(data);
    });
  }

  function approve() {
    if (!review) return;
    const { id, pair, rate, effectiveFrom, effectiveTo, reason } = review.intent;
    void run('approve', async () => {
      const { rateRange } = await invoke('companyFxRangeApprove', {
        id, pair, rate, effectiveFrom, effectiveTo, reason, reviewFingerprint: review.reviewFingerprint,
      }, { invalidateCache: false });
      if (rateRange?.id !== id) throw new Error('Could not confirm approval. Retry this same review to verify the result.');
      setReview(null);
      setDraft({ ...EMPTY_DRAFT, pair });
      setNotice(`Approved ${pair} at ${rateRange.rate} for ${effectiveFrom} through ${effectiveTo}.`);
    });
  }

  function saveThreshold(event) {
    event.preventDefault();
    setReview(null);
    void run('threshold', async () => {
      const { threshold } = await invoke('companyFxRangeThresholdSave', {
        thresholdPercent: thresholdDraft, expectedRevision: settings.threshold.revision,
      }, { invalidateCache: false });
      if (threshold?.revision !== settings.threshold.revision + 1) {
        throw new Error('Could not confirm the threshold update. Refresh the saved threshold before retrying.');
      }
      setSettings(current => ({ ...current, threshold }));
      setThresholdDraft(threshold.thresholdPercent);
      setNotice(`Warning threshold saved at ${threshold.thresholdPercent}%.`);
    });
  }

  function lookupRange(event) {
    event.preventDefault();
    setLookup(null);
    void run('lookup', async () => {
      const result = await invoke('companyFxRangeForDate', { pair: draft.pair, date: checkDate });
      if (!result || !Object.hasOwn(result, 'rateRange')) throw new Error('Could not verify the approved FX rate.');
      setLookup({ date: checkDate, pair: draft.pair, rateRange: result.rateRange });
    });
  }

  if (!settings) return null;
  const { market, threshold } = settings;
  const busy = Boolean(pending);
  const benchmark = review && {
    ...review.reference,
    calculation: review.market?.benchmarks?.[review.intent.pair]?.calculation,
  };

  return (
    <section aria-label="Trade FX rates" className="mt-4 space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Trade FX rates</h2>
          <p className="mt-1 text-xs text-muted-foreground">Approve a company valuation rate for an inclusive Hong Kong date range. ECB rates are reference suggestions.</p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => { setReview(null); void run('refresh', () => refresh()); }}>
          {pending === 'refresh' ? 'Refreshing…' : 'Refresh rates and threshold'}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}

      <div className="divide-y divide-border rounded-md border border-border">
        {Object.entries(DIRECTIONS).map(([pair, direction]) => {
          const suggestion = market.benchmarks[pair];
          return <div key={pair} className="grid grid-cols-[minmax(100px,1fr)_minmax(180px,2fr)_auto] items-center gap-3 px-3 py-2.5 text-xs text-muted-foreground">
            <div><span className="font-medium text-foreground">{pair}</span><span className="ml-2">{direction}</span></div>
            <div><BenchmarkDetail benchmark={suggestion} /></div>
            {suggestion?.status === 'available' && <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => updateDraft({ pair, rate: suggestion.rate })} aria-label={`Use ${pair} suggestion`}>Use suggestion</Button>}
          </div>;
        })}
      </div>

      <form onSubmit={requestReview} className="space-y-3">
        <div className="grid grid-cols-4 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="trade-fx-pair">Currency pair</Label>
            <Select value={draft.pair} onValueChange={pair => updateDraft({ pair, rate: '' })} disabled={busy}>
              <SelectTrigger id="trade-fx-pair"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.keys(DIRECTIONS).map(pair => <SelectItem key={pair} value={pair}>{pair}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="trade-fx-rate">{DIRECTIONS[draft.pair]}</Label>
            <Input id="trade-fx-rate" type="number" min="0.000001" max="100" step="0.000001" required
              value={draft.rate} disabled={busy} onChange={event => updateDraft({ rate: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="trade-fx-from">Effective from</Label>
            <Input id="trade-fx-from" type="date" required value={draft.effectiveFrom} disabled={busy}
              onChange={event => updateDraft({ effectiveFrom: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="trade-fx-to">Effective through</Label>
            <Input id="trade-fx-to" type="date" required min={draft.effectiveFrom || undefined} value={draft.effectiveTo} disabled={busy}
              onChange={event => updateDraft({ effectiveTo: event.target.value })} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="trade-fx-reason">Approval reason</Label>
          <Textarea id="trade-fx-reason" value={draft.reason} required minLength={5} maxLength={1000} rows={2} disabled={busy}
            onChange={event => updateDraft({ reason: event.target.value })} />
        </div>
        <Button type="submit" variant="outline" disabled={busy || Boolean(review)}>
          {pending === 'review' ? 'Reviewing…' : 'Review rate'}
        </Button>
      </form>

      {review && <div aria-label="Rate approval review" className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
        <div className="space-y-1 text-sm">
          <p className="font-semibold">{review.intent.pair} · {review.intent.rate} {DIRECTIONS[review.intent.pair]}</p>
          <p className="text-xs text-muted-foreground">{review.intent.effectiveFrom} through {review.intent.effectiveTo} · <BenchmarkDetail benchmark={benchmark} /></p>
          {review.comparison.warning && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
            This rate differs from the ECB reference by more than the {review.reference.thresholdPercent}% warning threshold.
          </p>}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" disabled={busy} onClick={approve}>{pending === 'approve' ? 'Approving…' : 'Approve rate'}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setReview(null)}>Cancel review</Button>
        </div>
      </div>}

      <div className="grid grid-cols-2 gap-4 border-t border-border pt-4">
        <form onSubmit={saveThreshold} className="space-y-2">
          <Label htmlFor="trade-fx-threshold">Warning threshold (%)</Label>
          <div className="flex items-center gap-2">
            <Input id="trade-fx-threshold" type="number" min="0" max="100" step="0.000000000001" required
              value={thresholdDraft} disabled={busy}
              onChange={event => { setThresholdDraft(event.target.value); setReview(null); }} />
            <Button type="submit" size="sm" variant="outline" disabled={busy || thresholdDraft === threshold.thresholdPercent}>
              {pending === 'threshold' ? 'Saving…' : 'Save threshold'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {threshold.changedAt ? `Revision ${threshold.revision} · Updated ${showAuditTime(threshold.changedAt)} (Hong Kong)` : 'Default threshold · 0.5%'}
          </p>
        </form>
        <form onSubmit={lookupRange} className="space-y-2">
          <Label htmlFor="trade-fx-lookup">Approved {draft.pair} rate on date</Label>
          <div className="flex items-center gap-2">
            <Input id="trade-fx-lookup" type="date" required value={checkDate} disabled={busy}
              onChange={event => { setCheckDate(event.target.value); setLookup(null); }} />
            <Button type="submit" size="sm" variant="outline" disabled={busy}>{pending === 'lookup' ? 'Checking…' : 'Check rate'}</Button>
          </div>
          {lookup && <p role="status" className="text-xs text-muted-foreground">
            {lookup.rateRange
              ? `${lookup.rateRange.rate} ${DIRECTIONS[lookup.pair]}, effective ${lookup.rateRange.effectiveFrom} through ${lookup.rateRange.effectiveTo}.`
              : `No approved ${lookup.pair} rate covers ${lookup.date}.`}
          </p>}
        </form>
      </div>
    </section>
  );
}

export default function TradeFxRangeSettings() {
  const { hasCapability, hasModuleAccess, user } = useAuth();
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const allowed = Boolean(user?.id) && hasCapability('financial_report_settings_manage') && MODULES.some(hasModuleAccess);
  return desktop && allowed ? <TradeFxRangeForm key={user?.id} /> : null;
}
