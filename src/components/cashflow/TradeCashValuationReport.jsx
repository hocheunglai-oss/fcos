import { useEffect, useRef, useState } from 'react';
import { appClient } from '@/api/appClient';
import TableShell from '@/components/common/TableShell';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/lib/AuthContext';

const SIDES = { Sell: 'Buyer cash', Buy: 'Supplier cash' };
const PAGE_SIZE = 50;
const HONG_KONG_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit',
});

function startingFilters(dateFrom, dateTo) {
  const today = HONG_KONG_DAY.format(new Date());
  const toDate = dateTo && dateTo < today ? dateTo : today;
  return { fromDate: dateFrom && dateFrom <= toDate ? dateFrom : toDate, toDate, direction: 'both' };
}

function money(value, currency) {
  if (typeof value !== 'string' || !/^-?\d+\.\d{2}$/.test(value)) return 'Unavailable';
  const [whole, fraction] = value.split('.');
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}

function CashEvents({ title, events }) {
  const [page, setPage] = useState(0);
  const start = page * PAGE_SIZE;
  const visible = events.slice(start, start + PAGE_SIZE);
  return (
    <TableShell title={`${title} events`} bodyClassName="p-0">
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead className="bg-muted/35 text-xs text-muted-foreground">
            <tr><th className="p-2.5">Payment date (HKT)</th><th className="p-2.5">Event</th><th className="p-2.5 text-right">Original cash flow</th><th className="p-2.5 text-right">USD cash flow</th><th className="p-2.5">Valuation</th></tr>
          </thead>
          <tbody>
            {visible.map(event => <tr key={event.id} className="border-t border-border">
              <td className="p-2.5 tabular-nums">{event.paymentDate}</td>
              <td className="p-2.5">{event.kind}</td>
              <td className="p-2.5 text-right tabular-nums">{money(event.nativeCashFlow, event.nativeCurrency)}</td>
              <td className="p-2.5 text-right tabular-nums">{event.valuationStatus === 'pending' ? '—' : money(event.usdCashFlow, 'USD')}</td>
              <td className="p-2.5">{event.valuationStatus === 'pending'
                ? <span className="font-medium text-amber-700 dark:text-amber-400">Pending</span> : 'Valued'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {events.length > PAGE_SIZE && <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        <span aria-live="polite">{start + 1}–{start + visible.length} of {events.length}</span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button type="button" variant="outline" size="sm" disabled={start + visible.length >= events.length} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </div>}
    </TableShell>
  );
}

function CashSide({ direction, report }) {
  const title = SIDES[direction];
  const summary = report.totalsByDirection.find(row => row.direction === direction);
  if (!summary) return <p className="rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">No {title.toLowerCase()} events in this period.</p>;
  const events = report.events.filter(event => event.direction === direction);
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-sm text-muted-foreground">
          {summary.usdComplete
            ? <>USD net cash flow <strong className="tabular-nums text-foreground">{money(summary.usdCashFlow, 'USD')}</strong></>
            : <span className="font-medium text-amber-700 dark:text-amber-400">USD total incomplete · {summary.pendingCount} pending</span>}
        </span>
      </div>
      {!summary.usdComplete && <p className="text-sm text-muted-foreground">
        {summary.valuedUsdCashFlow == null
          ? 'No USD-valued events.'
          : <>Valued USD cash flow only <strong className="tabular-nums text-foreground">{money(summary.valuedUsdCashFlow, 'USD')}</strong></>}
      </p>}

      <TableShell title="Original currency totals" bodyClassName="p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/35 text-xs text-muted-foreground">
            <tr><th className="p-2.5">Currency</th><th className="p-2.5 text-right">Gross original</th><th className="p-2.5 text-right">Net cash flow</th><th className="p-2.5 text-right">Pending original</th></tr>
          </thead>
          <tbody>
            {Object.entries(summary.originalByCurrency).map(([currency, original]) => {
              const pending = summary.pendingOriginalByCurrency[currency];
              return <tr key={currency} className="border-t border-border">
                <td className="p-2.5 font-medium">{currency}</td>
                <td className="p-2.5 text-right tabular-nums">{money(original.grossOriginalAmount, currency)}</td>
                <td className="p-2.5 text-right tabular-nums">{money(original.cashFlow, currency)}</td>
                <td className="p-2.5 text-right tabular-nums">{pending ? `${money(pending.grossOriginalAmount, currency)} · ${pending.eventCount} ${pending.eventCount === 1 ? 'event' : 'events'}` : '—'}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </TableShell>
      <CashEvents title={title} events={events} />
    </section>
  );
}

function ReportBody({ dateFrom, dateTo }) {
  const [filters, setFilters] = useState(() => startingFilters(dateFrom, dateTo));
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const activeRequest = useRef(null);
  useEffect(() => () => activeRequest.current?.abort(), []);

  function setField(field, value) {
    setFilters(current => ({ ...current, [field]: value }));
    setReport(null);
    setError('');
  }

  async function run(event) {
    event.preventDefault();
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const payload = { ...filters, direction: filters.direction === 'both' ? null : filters.direction };
    setReport(null);
    setError('');
    setLoading(true);
    try {
      const { data } = await appClient.functions.invoke('tradeCashValuationReport', payload, { cache: false, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (data?.error) {
        setError(data.code === 'TRADE_CASH_REPORT_UNAVAILABLE' ? 'Actual cash valuation reporting is unavailable.' : data.error);
      } else if (!Array.isArray(data?.events) || !Array.isArray(data?.totalsByDirection)
          || Object.keys(payload).some(field => data.filters?.[field] !== payload[field])) {
        setError('The report response could not be verified for this payment date range.');
      } else {
        setReport(data);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || 'Could not load actual cash valuations.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <div className="space-y-4">
    <form onSubmit={run} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-3 rounded-md border border-border p-3">
      <div className="space-y-1">
        <Label htmlFor="trade-cash-report-from">Payment from (HKT)</Label>
        <Input id="trade-cash-report-from" type="date" required value={filters.fromDate} max={filters.toDate || undefined}
          disabled={loading} onChange={event => setField('fromDate', event.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="trade-cash-report-to">Payment through (HKT)</Label>
        <Input id="trade-cash-report-to" type="date" required value={filters.toDate} min={filters.fromDate || undefined}
          disabled={loading} onChange={event => setField('toDate', event.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="trade-cash-report-side">Trade side</Label>
        <Select value={filters.direction} disabled={loading} onValueChange={value => setField('direction', value)}>
          <SelectTrigger id="trade-cash-report-side"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="both">Buyer and supplier</SelectItem><SelectItem value="Sell">Buyer</SelectItem><SelectItem value="Buy">Supplier</SelectItem></SelectContent>
        </Select>
      </div>
      <Button type="submit" disabled={loading}>{loading ? 'Running…' : 'Run report'}</Button>
    </form>
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading actual cash valuations…</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
    {report?.totals?.eventCount > 0 && report.filters.direction == null &&
      <section aria-label="Combined cash flow" className="rounded-md border border-border px-3 py-2 text-sm">
        {report.totals.usdComplete
          ? <>Combined USD net cash flow <strong className="tabular-nums">{money(report.totals.usdCashFlow, 'USD')}</strong></>
          : <span className="font-medium text-amber-700 dark:text-amber-400">Combined USD total incomplete · {report.totals.pendingCount} pending</span>}
        {!report.totals.usdComplete && report.totals.valuedUsdCashFlow != null &&
          <p className="mt-1 text-muted-foreground">Valued USD cash flow only <strong className="tabular-nums">{money(report.totals.valuedUsdCashFlow, 'USD')}</strong></p>}
      </section>}
    {report && (report.filters.direction ? [report.filters.direction] : ['Sell', 'Buy'])
      .map(direction => <CashSide key={direction} direction={direction} report={report} />)}
  </div>;
}

export default function TradeCashValuationReport({ dateFrom, dateTo }) {
  const { user, hasCapability, hasModuleAccess, deploymentMutationAllowed } = useAuth();
  const [desktop, setDesktop] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => {
      setDesktop(query.matches);
      if (!query.matches) setOpen(false);
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  if (!desktop || user?.active !== true || user.user_type === 'interoffice' || !deploymentMutationAllowed
      || !hasModuleAccess('cashflow_forecast') || !hasCapability('cashflow_bank_reconcile')) return null;

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" variant="outline">Actual cash report</Button></DialogTrigger>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>Actual cash valuations</DialogTitle>
        <DialogDescription>Bank cash events by actual payment date. The Hong Kong payment date range includes both end dates.</DialogDescription>
      </DialogHeader>
      {open && <ReportBody dateFrom={dateFrom} dateTo={dateTo} />}
    </DialogContent>
  </Dialog>;
}
