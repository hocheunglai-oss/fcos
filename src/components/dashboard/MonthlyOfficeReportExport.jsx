import { useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { appClient } from '@/api/appClient';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { getRecentYears } from '@/lib/dashboardFilters';
import { hongKongDateOnly } from '@/lib/exceptionReviewSchedule';

export default function MonthlyOfficeReportExport() {
  const currentYear = Number(hongKongDateOnly(new Date()).slice(0, 4));
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(currentYear);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  function changeOpen(next) {
    if (next) {
      setYear(currentYear);
      setError('');
    } else {
      abortRef.current?.abort();
      abortRef.current = null;
      setBusy(false);
    }
    setOpen(next);
  }

  async function exportReport(event) {
    event.preventDefault();
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError('');
    setBusy(true);
    try {
      const result = await appClient.functions.download('dashboardMonthlyOfficeReportExport', { year }, { signal: controller.signal });
      controller.signal.throwIfAborted();
      if (result.blob.type !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || result.blob.size === 0) {
        throw new Error('FCOS did not return an Excel workbook.');
      }
      const { downloadDashboardStemWorkbook } = await import('@/lib/dashboardStemExport');
      controller.signal.throwIfAborted();
      downloadDashboardStemWorkbook(result.blob, result.filename);
      changeOpen(false);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || 'The report could not be downloaded.');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="hidden h-8 text-xs md:inline-flex">
          <Download className="mr-1 h-3.5 w-3.5" /> Export Monthly Office Report
        </Button>
      </DialogTrigger>
      <DialogContent aria-busy={busy}>
        <DialogHeader>
          <DialogTitle>Export Monthly Office Report</DialogTitle>
          <DialogDescription>Download all 12 months for HK and Korea using the STEMs you can access.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={exportReport}>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Reporting year
            <select className="h-9 rounded-md border bg-background px-3" value={year} disabled={busy} onChange={(event) => setYear(Number(event.target.value))}>
              {getRecentYears(currentYear, 4).map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {busy && <p role="status" className="text-sm text-muted-foreground">Preparing the Excel report…</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => changeOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              Download XLSX
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
