import { useCallback, useEffect, useState } from 'react';
import { ListChecks, RefreshCw } from 'lucide-react';
import { appClient } from '@/api/appClient';
import PageHeader from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const STATUS = {
  withdrawn: 'Withdrawn',
  pending_verification: 'Awaiting deployment verification',
  ready_for_testing: 'Ready for QAT',
  qat_accepted_production_hold: 'QAT accepted · Production hold',
  qat_changes_requested: 'Changes requested · Production hold',
  production_approved: 'Production approved',
  released: 'Released',
};
const targetName = (target) => target === 'salesforce' ? 'Salesforce' : 'FCOS';
function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

export default function ReleaseListPanel() {
  const [data, setData] = useState({ entries: [], canManage: false, canAccept: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const [accepting, setAccepting] = useState(null);
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await appClient.functions.invoke('releaseList', { action: 'list' }, { cache: false, force: true });
      if (response.error || response.data?.error) throw new Error(response.data?.error || response.error);
      setData(response.data || { entries: [] });
    } catch (err) { setError(err.message || 'Could not load the Release List.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function submit(payload, success) {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await appClient.functions.invoke(payload.action === 'recordAcceptance' ? 'releaseListAcceptance' : 'releaseListSave', payload, { cache: false });
      if (response.error || response.data?.error) throw new Error(response.data?.error || response.error);
      setEditing(null); setAccepting(null); setNotice(success);
      await load();
    } catch (err) { setError(err.message || 'The request could not be completed.'); }
    finally { setBusy(false); }
  }

  function edit(entry) {
    const { title, description, testSteps, testerLabel, testStem } = entry;
    setForm({ title, description, testSteps, testerLabel, testStem });
    setEditing(entry);
    setAccepting(null);
    setNotice('');
    setError('');
  }

  function startTest(entry, item, decision) {
    setAccepting({ id:entry.id, expectedUpdatedAt:entry.updatedAt, target:item.target, revision:item.revision, evidenceFingerprint:item.evidenceFingerprint });
    setOutcome(decision);
    setNotes('');
    setEditing(null);
    setNotice('');
    setError('');
  }

  const field = key => ({ value:form[key] || '', onChange:event => setForm({ ...form, [key]:event.target.value }) });

  return (
    <div className="workspace-administration-canvas mx-auto max-w-7xl p-6 lg:p-8">
      <PageHeader icon={ListChecks} eyebrow="Operations" title="Release List"
        description="Verified releases appear automatically. Testing a release keeps Production on hold until separate approval." />
      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">New deployments are checked every 10 minutes.</p>
        <Button type="button" variant="outline" onClick={load} disabled={loading || busy || !!editing || !!accepting}>
          <RefreshCw className="mr-2 h-4 w-4" />Refresh
        </Button>
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{String(error)}</p>}
      {notice && <p role="status" className="mt-4 text-sm text-green-700">{notice}</p>}
      {loading ? <p role="status" className="mt-6 text-sm">Loading releases…</p> : !data.entries?.length
        ? <p className="mt-6 text-sm text-muted-foreground">No verified releases yet.</p>
        : <div className="mt-5 space-y-4">{data.entries.map(entry => (
          <article key={entry.id} className="rounded-lg border bg-card p-5">
            {editing?.id === entry.id ? (
              <form className="space-y-4" onSubmit={event => {
                event.preventDefault();
                submit({ action:'update', id:entry.id, expectedUpdatedAt:editing.updatedAt, ...form }, 'Release details saved.');
              }}>
                <h2 className="font-semibold">Edit release details</h2>
                <div><Label htmlFor="release-title">Title</Label>
                  <Input id="release-title" {...field('title')} maxLength={160} required /></div>
                <div><Label htmlFor="release-description">What changed</Label>
                  <Textarea id="release-description" {...field('description')} maxLength={3000} /></div>
                <div><Label htmlFor="release-steps">How to test</Label>
                  <Textarea id="release-steps" {...field('testSteps')} placeholder="List the steps and expected result." maxLength={2000} /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label htmlFor="release-tester">Assigned tester</Label>
                    <Input id="release-tester" {...field('testerLabel')} maxLength={120} placeholder="Name or team" />
                    <p className="mt-1 text-xs text-muted-foreground">This label does not grant access or notify anyone.</p></div>
                  {entry.targets.some(t => t.target === 'salesforce') && <div>
                    <Label htmlFor="release-record">QAT test STEM</Label>
                    <Input id="release-record" {...field('testStem')} placeholder="Paste a QAT STEM link or record ID" />
                  </div>}
                </div>
                <div className="flex gap-2">
                  <Button disabled={busy || !form.title?.trim()} type="submit">Save details</Button>
                  <Button disabled={busy} variant="outline" type="button" onClick={() => setEditing(null)}>Cancel</Button>
                </div>
              </form>
            ) : <>
              <header className="flex items-start justify-between gap-4">
                <h2 className="font-semibold">{entry.title}</h2>
                {data.canManage && <Button variant="outline" size="sm" disabled={busy || !!editing || !!accepting}
                  onClick={() => edit(entry)}>Edit details</Button>}
              </header>
              {entry.description && <p className="mt-2 whitespace-pre-wrap text-sm">{entry.description}</p>}
              {entry.testerLabel && <p className="mt-2 text-sm">Assigned to {entry.testerLabel}</p>}
              {entry.testSteps && <div className="mt-4 rounded-md bg-muted p-4 text-sm">
                <h3 className="font-semibold">How to test</h3>
                <p className="mt-1 whitespace-pre-wrap">{entry.testSteps}</p>
              </div>}
              {entry.targets.map(item => {
                const selected = accepting?.id === entry.id && accepting.target === item.target;
                const url = safeUrl(item.testingUrl);
                return <section key={item.target} className="mt-4 border-t pt-4 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="font-semibold">{targetName(item.target)}</h3>
                    <span className="rounded bg-muted px-2 py-1">{STATUS[item.status] || STATUS.pending_verification}</span>
                  </div>
                  {item.acceptance && <div className="mt-3">
                    <p>{item.acceptance.outcome === 'accepted' ? 'Accepted' : 'Changes requested'} · {new Date(item.acceptance.reviewedAt).toLocaleString()}</p>
                    <p className="whitespace-pre-wrap">{item.acceptance.notes}</p>
                  </div>}
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {url && <Button asChild variant="outline"><a href={url} target="_blank" rel="noopener noreferrer">
                      {item.target === 'salesforce' ? (entry.testStem ? 'Open QAT test STEM' : 'Open Salesforce QAT') : 'Open FCOS staging'}
                    </a></Button>}
                    {data.canAccept && item.canAccept && !selected && <>
                      <Button disabled={busy || !!accepting || !!editing} onClick={() => startTest(entry, item, 'accepted')}>Pass testing</Button>
                      <Button variant="outline" disabled={busy || !!accepting || !!editing} onClick={() => startTest(entry, item, 'changes_requested')}>Request changes</Button>
                    </>}
                  </div>
                  {selected && <form className="mt-3 space-y-3 rounded-md border p-4" onSubmit={event => {
                    event.preventDefault();
                    submit({ action:'recordAcceptance', ...accepting, outcome, notes }, 'Test outcome recorded. Production remains on hold.');
                  }}>
                    <p className="font-semibold">{outcome === 'accepted' ? 'Confirm testing passed' : 'Request changes'}</p>
                    <Label htmlFor="release-notes">Test notes</Label>
                    <Textarea id="release-notes" value={notes} maxLength={2000} onChange={event => setNotes(event.target.value)}
                      placeholder="What did you test? What happened?" />
                    <div className="flex gap-2">
                      <Button type="submit" disabled={busy}>Save outcome</Button>
                      <Button type="button" variant="outline" disabled={busy} onClick={() => setAccepting(null)}>Cancel</Button>
                    </div>
                  </form>}
                  <details className="mt-3 text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Technical details</summary>
                    <dl className="mt-3 grid grid-cols-[10rem_1fr] gap-2">
                      <dt>Revision</dt><dd className="break-all">{item.revision || 'Pending'}</dd>
                      <dt>Release reference</dt><dd className="break-all">{item.releaseId || 'Pending'}</dd>
                      {item.journalSha && <><dt>Journal commit SHA</dt><dd className="break-all">{item.journalSha}</dd></>}
                      {item.acceptance && <><dt>Reviewer ID</dt><dd>{item.acceptance.reviewedBy}</dd></>}
                    </dl>
                    {(item.evidence || []).map(link => safeUrl(link.url) &&
                      <a key={link.url} href={safeUrl(link.url)} target="_blank" rel="noopener noreferrer"
                        className="mr-4 mt-3 inline-block underline">{link.label}</a>)}
                  </details>
                </section>;
              })}
            </>}
          </article>
        ))}</div>}
    </div>
  );
}
