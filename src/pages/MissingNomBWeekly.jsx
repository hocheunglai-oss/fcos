import { weeklyReminderSummary, weeklyScoringSummary } from '../../shared/nomBWeeklyCoverage.js';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { appClient } from '@/api/appClient';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const metrics = [
  ['missing', 'Missing'], ['overdue', 'Overdue'], ['overdueDelivered', 'Overdue (Delivered)'],
  ['filed', 'Verified filings'], ['onTime', 'On time'], ['due', 'Scored cases'],
  ['remindersWeek', 'Reminders this week'], ['remindersTotal', 'Reminders total'],
];
const trendMetrics = metrics.filter(([key]) => ['missing', 'overdue', 'overdueDelivered', 'remindersWeek'].includes(key));
const tone = (key) => key === 'overdueDelivered' ? 'text-red-700 bg-red-50' : key === 'overdue' ? 'text-amber-800 bg-amber-50' : '';
const value = (v) => v === null || v === undefined || v === '' ? '—' : String(v);
const hkDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', dateStyle: 'short' });
const date = (v) => {
  if (typeof v !== 'string') return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const instant = new Date(v);
  return Number.isFinite(instant.valueOf()) ? hkDate.format(instant) : '—';
};
const metricValue = (row, key) => key === 'onTime'
  ? row?.due ? `${row.onTime}/${row.due} (${Math.round(row.onTime * 100 / row.due)}%)` : '—'
  : value(row?.[key]);
const validWeek = (week) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week || '')) return false;
  const parsed = new Date(`${week}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === week && parsed.getUTCDay() === 1;
};

function Table({ children }) {
  return <div className="overflow-x-auto rounded-lg border border-slate-200"><table className="w-full text-left text-sm">{children}</table></div>;
}
const heading = 'whitespace-nowrap border-b bg-slate-50 px-3 py-2 font-semibold';
const cell = 'whitespace-nowrap border-b border-slate-100 px-3 py-2';

export default function MissingNomBWeekly() {
  const [params, setParams] = useSearchParams();
  const week = params.get('week') || '';
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [trader, setTrader] = useState('all');
  const [status, setStatus] = useState('all');

  useEffect(() => {
    let active = true;
    setSnapshot(null);
    setTrader('all');
    setStatus('all');
    if (week && !validWeek(week)) {
      setError('Select a Monday for the report week.');
      setLoading(false);
      return () => { active = false; };
    }
    setError('');
    setLoading(true);
    appClient.functions.invoke('missingNomBWeeklySnapshot', { week: week || undefined }, { cache: false }).then((response) => {
      if (!active) return;
      if (response?.data?.error || !response?.data?.snapshot) {
        const message = response?.data?.error;
        setError(typeof message === 'string' ? message : message?.message || 'This report is unavailable or you do not have access.');
      } else setSnapshot(response.data.snapshot);
    }).catch((err) => { if (active) setError(err?.message || 'Unable to load this report.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [week]);

  const { traders, rows } = useMemo(() => {
    const roster = snapshot?.traders || [];
    const counts = new Map();
    for (const { name } of roster) counts.set(name, (counts.get(name) || 0) + 1);
    const positions = new Map();
    const traders = roster.map((entry, index) => {
      const { name, traderId } = entry;
      const position = (positions.get(name) || 0) + 1;
      positions.set(name, position);
      return {
        ...entry,
        key: traderId ? String(traderId) : `legacy:${index}`,
        label: counts.get(name) > 1 ? `${value(name)} (${position})` : value(name),
      };
    });
    const byId = new Map(traders.filter(t => t.traderId).map(t => [t.key, t]));
    const byName = new Map(traders.filter(t => t.name && counts.get(t.name) === 1).map(t => [t.name, t]));
    const rows = (snapshot?.cases || []).map(item => {
      const name = typeof item.trader === 'object' ? item.trader?.name : item.trader;
      const id = item.trader?.traderId || item.trader?.id;
      // A legacy name can identify a trader only when unique in this snapshot.
      const owner = id ? byId.get(String(id)) : byName.get(name);
      return { ...item, ownerKey: owner?.key, ownerLabel: owner?.label ?? value(name) };
    });
    return { traders, rows };
  }, [snapshot]);

  const cases = rows.filter(item =>
    (trader === 'all' || item.ownerKey === trader)
    && (status === 'all' || (status === 'overdue' && item.overdue) || (status === 'delivered' && item.overdueDelivered))
  );

  const scoring = weeklyScoringSummary(snapshot);
  const reminders = weeklyReminderSummary(snapshot);
  return <main className="mx-auto max-w-[1600px] space-y-6 p-6">
    <header className="space-y-2"><h1 className="text-2xl font-semibold">Weekly Missing Nom B report</h1>
      <p className="text-sm text-slate-600">Snapshot for the cohort created from 1 November 2026. Weeks use Hong Kong dates.</p>
      <label className="flex items-center gap-2 text-sm font-medium">Week commencing Monday <input aria-label="Week commencing Monday" type="date" value={week} onChange={(event) => { const next = new URLSearchParams(params); next.set('week', event.target.value); setParams(next); }} className="rounded border border-slate-300 px-2 py-1" /></label>
    </header>
    {loading && <p role="status">Loading report…</p>}
    {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}
    {snapshot && <>
      <p className="text-sm text-slate-600">Period: {date(snapshot.periodStart)} to {date(snapshot.periodEnd)} · As of: {value(snapshot.asOf)} · Week: {value(snapshot.week)}</p>
      <p role={reminders.incomplete ? 'alert' : undefined} className={reminders.incomplete
        ? 'rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900'
        : 'text-sm text-slate-600'}>{reminders.text}</p>
      {scoring && (
        <section aria-label="On-time scoring coverage" className={`rounded border px-4 py-3 text-sm ${scoring.excluded ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-slate-200 text-slate-700'}`}>
          <strong>{scoring.headline}</strong>
          {scoring.detail && <p className="mt-1">{scoring.detail}</p>}
        </section>
      )}
      <section aria-labelledby="totals-heading"><h2 id="totals-heading" className="mb-3 text-lg font-semibold">Overall</h2><div className="flex flex-wrap gap-3">{metrics.map(([key, label]) => <div key={key} className={`min-w-36 rounded-lg border p-3 ${tone(key)}`}><div className="text-sm">{label}</div><div className="text-2xl font-semibold">{metricValue(snapshot.totals, key)}</div></div>)}</div></section>
      <section aria-labelledby="traders-heading"><h2 id="traders-heading" className="mb-3 text-lg font-semibold">By trader</h2><Table><thead><tr><th className={heading}>Trader</th>{metrics.map(([key, label]) => <th key={key} className={`${heading} ${tone(key)}`}>{label}</th>)}</tr></thead><tbody>{traders.map((item) => <tr key={item.key}><td className={cell}>{item.label}</td>{metrics.map(([key]) => <td key={key} className={`${cell} ${tone(key)}`}>{metricValue(item, key)}</td>)}</tr>)}</tbody></Table></section>
      <section aria-labelledby="trend-heading"><h2 id="trend-heading" className="mb-3 text-lg font-semibold">Overall weekly trend</h2>
        <div role="img" aria-label="Weekly trend chart: Missing, Overdue, Overdue (Delivered), and Reminders this week" className="h-72 w-full rounded-lg border p-3">
          <ResponsiveContainer width="100%" height="100%"><LineChart data={snapshot.trend || []} margin={{ top: 8, right: 20, bottom: 8, left: 0 }}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="week" /><YAxis allowDecimals={false} /><Tooltip /><Legend />
            <Line name="Missing" dataKey="missing" stroke="#2563eb" strokeWidth={2} connectNulls={false} />
            <Line name="Overdue" dataKey="overdue" stroke="#d4a000" strokeWidth={2} connectNulls={false} />
            <Line name="Overdue (Delivered)" dataKey="overdueDelivered" stroke="#b91c1c" strokeWidth={2} connectNulls={false} />
            <Line name="Reminders this week" dataKey="remindersWeek" stroke="#6d28d9" strokeWidth={2} connectNulls={false} />
          </LineChart></ResponsiveContainer>
        </div><Table><thead><tr><th className={heading}>Week</th>{trendMetrics.map(([key, label]) => <th key={key} className={`${heading} ${tone(key)}`}>{label}</th>)}</tr></thead><tbody>{(snapshot.trend || []).map((item, index) => <tr key={item?.week || index}><td className={cell}>{value(item?.week)}</td>{trendMetrics.map(([key]) => <td key={key} className={`${cell} ${tone(key)}`}>{value(item?.[key])}</td>)}</tr>)}</tbody></Table><p className="mt-2 text-xs text-slate-500">— indicates an unavailable snapshot or value.</p></section>
      <section aria-labelledby="cases-heading"><h2 id="cases-heading" className="mb-3 text-lg font-semibold">Cases</h2><div className="mb-3 flex gap-4 text-sm"><label>Trader <select aria-label="Trader" value={trader} onChange={(event) => setTrader(event.target.value)} className="rounded border p-1"><option value="all">All traders</option>{traders.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label><label>Status <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)} className="rounded border p-1"><option value="all">All cases</option><option value="overdue">Overdue</option><option value="delivered">Overdue (Delivered)</option></select></label></div>
        <Table><thead><tr>{['Reference', 'Trader', 'Buyer', 'Vessel', 'Port', 'Created', 'Deadline', 'Actual delivery', 'Last reminder', 'Status', 'Reason'].map((label) => <th key={label} className={heading}>{label}</th>)}</tr></thead><tbody>{cases.map((item) => <tr key={item.stemId}><td className={cell}>{value(item.reference)}</td><td className={cell}>{item.ownerLabel}</td><td className={cell}>{value(item.buyer)}</td><td className={cell}>{value(item.vessel)}</td><td className={cell}>{value(item.port)}</td><td className={cell}>{date(item.createdAt)}</td><td className={cell}>{date(item.deadline)}</td><td className={cell}>{date(item.actualDeliveryDate)}</td><td className={cell}>{date(item.lastReminderAt)}</td><td className={`${cell} ${tone(item.overdueDelivered ? 'overdueDelivered' : item.overdue ? 'overdue' : '')}`}>{item.overdueDelivered ? 'Overdue (Delivered)' : item.overdue ? 'Overdue' : '—'}</td><td className="border-b px-3 py-2">{value(item.reason)}</td></tr>)}</tbody></Table>{cases.length === 0 && <p className="py-3 text-sm text-slate-500">No cases match these filters.</p>}</section>
      {snapshot.unresolvedRecipients > 0 && <p className="text-sm text-slate-700">{snapshot.unresolvedRecipients} buyer-trader assignments could not be matched to a verified active FCOS address.</p>}

      {!scoring && snapshot.unverified != null && <section><h2 className="mb-2 text-lg font-semibold">Unverified</h2><p className="text-sm text-slate-600">{typeof snapshot.unverified === 'object' ? JSON.stringify(snapshot.unverified) : value(snapshot.unverified)}</p></section>}
    </>}
  </main>;
}
