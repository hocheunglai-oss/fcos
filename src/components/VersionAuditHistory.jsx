import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useVerifiedRelease } from '@/components/ReleaseLabel';
import { formatReleaseLabel, datedAuditEntries } from '@/lib/releaseLabel';
import { VERIFIED_DATED_NOTES } from '@/lib/datedReleaseNotes';
import receipt from '../../api/_runtime-build-receipt.json';

const VERSION_HISTORY_ENDPOINT = '/api/app-version-history';

export default function VersionAuditHistory() {
  const release = useVerifiedRelease();
  const dated = datedAuditEntries(release, receipt, VERIFIED_DATED_NOTES);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestRef = useRef(null);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(VERSION_HISTORY_ENDPOINT, { headers: { accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) throw new Error(`Version history request failed (${response.status}).`);
      const payload = await response.json();
      if (!controller.signal.aborted) setHistory(Array.isArray(payload?.history) ? payload.history : []);
    } catch (loadError) {
      if (!controller.signal.aborted) setError(loadError?.message || 'Version history could not be loaded.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); return () => requestRef.current?.abort(); }, [load]);

  return (
    <div className="max-h-[62vh] space-y-4 overflow-auto pr-1">
      {dated.map((entry) => (
        <ReleaseNote key={entry.commit} title={entry.title} date={formatReleaseLabel(entry.releasedAt)} changes={entry.changes} />
      ))}
      <h3 className="text-sm font-medium text-muted-foreground">Earlier version history</h3>
      {loading ? (
        <div className="flex min-h-24 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading version history
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <div>{error}</div><Button type="button" variant="outline" size="sm" className="mt-3" onClick={load}>Try again</Button>
        </div>
      ) : history.length ? history.map((entry) => (
        <ReleaseNote key={entry.version} version={entry.version} title={entry.title} date={entry.releasedAt} changes={entry.changes} />
      )) : (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No published version history is available.</div>
      )}
    </div>
  );
}

function ReleaseNote({ version, title, date, changes }) {
  return (
    <section className="rounded-lg border border-border bg-card/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {version && <div className="text-sm font-semibold text-foreground">Version {version}</div>}
          <div className={version ? 'mt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground' : 'text-sm font-semibold text-foreground'}>{title}</div>
        </div>
        <div className="rounded-md border border-border bg-muted/40 px-2 py-1 text-xs font-medium text-muted-foreground">{date}</div>
      </div>
      <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
        {changes.map((change) => (
          <li key={change} className="flex gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span>{change}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
