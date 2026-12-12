import { useCallback, useEffect, useState } from 'react';
import { ListChecks, RefreshCw } from 'lucide-react';
import { appClient } from '@/api/appClient';
import PageHeader from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const TARGETS = ['salesforce', 'fcos'];
const STATUS = {
  pending_verification: 'Awaiting deployment verification',
  ready_for_testing: 'Ready for QAT',
  qat_accepted_production_hold: 'QAT accepted · Production hold',
  qat_changes_requested: 'Changes requested · Production hold',
  production_approved: 'Production approved',
  released: 'Released',
};
const targetName = (target) => target === 'salesforce' ? 'Salesforce' : 'FCOS';
const emptyForm = () => ({ title: '', description: '', targets: [] });
const targetForm = (entry) => ({ title: entry.title || '', description: entry.description || '', targets: (entry.targets || []).map(({ target, revision, releaseId, journalSha }) => ({ target, revision: revision || '', releaseId: releaseId || '', journalSha: journalSha || '' })) });

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

export default function ReleaseListPanel() {
  const [data, setData] = useState({ entries: [], canManage: false, canAccept: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [accepting, setAccepting] = useState(null);
  const [outcome, setOutcome] = useState('accepted');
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

  const setTarget = (target, enabled) => setForm((current) => ({ ...current, targets: enabled ? [...current.targets, { target, revision: '', releaseId: '', journalSha: '' }] : current.targets.filter((item) => item.target !== target) }));
  const editTarget = (target, field, value) => setForm((current) => ({ ...current, targets: current.targets.map((item) => item.target === target ? { ...item, [field]: value } : item) }));

  return (
    <div className="workspace-administration-canvas mx-auto max-w-7xl p-6 lg:p-8">
      <PageHeader icon={ListChecks} eyebrow="Operations" title="Release List" description="Track Salesforce and FCOS release targets and QAT outcomes in one place." />
      <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Production remains on hold until the existing release process has exact approval and verifies the live release. Use the existing release process to approve and deploy changes.</div>
      <div className="mt-5 flex items-center gap-2">
        {data.canManage && <Button type="button" onClick={() => { setForm(emptyForm()); setEditing('new'); setAccepting(null); }}>New release</Button>}
        <Button type="button" variant="outline" onClick={load} disabled={loading || busy}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button>
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{String(error)}</p>}
      {notice && <p role="status" className="mt-4 text-sm text-green-700">{notice}</p>}
      {editing && data.canManage && (
        <form className="mt-5 space-y-4 rounded-lg border bg-card p-5" onSubmit={(event) => { event.preventDefault(); submit({ action: editing === 'new' ? 'create' : 'update', ...(editing === 'new' ? {} : { id: editing.id, expectedUpdatedAt: editing.updatedAt }), ...form }, 'Release details saved.'); }}>
          <h2 className="font-semibold">{editing === 'new' ? 'New release' : 'Edit release details'}</h2>
          <div className="space-y-1"><Label htmlFor="release-title">Title</Label><Input id="release-title" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} required /></div>
          <div className="space-y-1"><Label htmlFor="release-description">Description</Label><Textarea id="release-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></div>
          <fieldset className="space-y-3"><legend className="text-sm font-medium">Targets</legend>
            {TARGETS.map((target) => {
              const selected = form.targets.find((item) => item.target === target);
              return <div key={target} className="rounded border p-3"><label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={!!selected} onChange={(event) => setTarget(target, event.target.checked)} />{targetName(target)}</label>{selected && <div className="mt-3 grid gap-3 md:grid-cols-2"><div className="space-y-1"><Label htmlFor={`${target}-revision`}>Revision</Label><Input id={`${target}-revision`} value={selected.revision} onChange={(event) => editTarget(target, 'revision', event.target.value)} /></div><div className="space-y-1"><Label htmlFor={`${target}-release-id`}>Release reference</Label><Input id={`${target}-release-id`} value={selected.releaseId} onChange={(event) => editTarget(target, 'releaseId', event.target.value)} /></div>{target === 'salesforce' && <div className="space-y-1"><Label htmlFor="salesforce-journal-sha">Journal commit SHA</Label><Input id="salesforce-journal-sha" value={selected.journalSha || ''} onChange={(event) => editTarget(target, 'journalSha', event.target.value)} pattern="[0-9a-fA-F]{40}" title="Enter a 40-character commit SHA" /></div>}</div>}</div>;
            })}
          </fieldset>
          <p className="text-xs text-muted-foreground">Deployment verification and release status are established by the release process.</p>
          <div className="flex gap-2"><Button type="submit" disabled={busy || !form.title.trim() || !form.targets.length}>Save</Button><Button type="button" variant="outline" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button></div>
        </form>
      )}
      {loading ? <p role="status" className="mt-6 text-sm text-muted-foreground">Loading releases…</p> : !data.entries?.length ? <p className="mt-6 text-sm text-muted-foreground">No releases have been recorded.</p> : <div className="mt-5 space-y-4">{data.entries.map((entry) => <article key={entry.id} className="rounded-lg border bg-card p-5">
        <div className="flex items-start justify-between gap-4"><div><h2 className="font-semibold">{entry.title}</h2>{entry.description && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{entry.description}</p>}</div>{data.canManage && <Button type="button" variant="outline" onClick={() => { setForm(targetForm(entry)); setEditing({ id: entry.id, updatedAt: entry.updatedAt }); setAccepting(null); }}>Edit</Button>}</div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">{(entry.targets || []).map((item) => <section key={item.target} className="rounded border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">{targetName(item.target)}</h3><span className="rounded bg-muted px-2 py-1 text-xs font-medium">{STATUS[item.status] || 'Awaiting deployment verification'}</span></div><p className="mt-2 break-all text-sm">Revision: {item.revision || 'Not specified'}</p>{(item.evidence || []).map((link, index) => { const href = safeUrl(link.url); return href ? <a key={index} className="mr-3 mt-2 inline-block text-sm text-blue-700 underline" href={href} target="_blank" rel="noreferrer">{link.label || 'Evidence'}</a> : null; })}
          {item.acceptance && <div className="mt-3 border-t pt-3 text-sm"><p className="font-medium">QAT: {item.acceptance.outcome === 'accepted' ? 'Accepted' : 'Changes requested'}</p><p className="mt-1 whitespace-pre-wrap">{item.acceptance.notes}</p><p className="mt-1 text-xs text-muted-foreground">{item.acceptance.reviewedBy || ''}{item.acceptance.reviewedAt ? ` · ${new Date(item.acceptance.reviewedAt).toLocaleString()}` : ''}</p></div>}
          {data.canAccept && item.canAccept && <Button type="button" variant="outline" className="mt-3" onClick={() => { setAccepting({ id: entry.id, target: item.target, revision: item.revision, evidenceFingerprint: item.evidenceFingerprint }); setOutcome('accepted'); setNotes(''); setEditing(null); }}>Record QAT outcome</Button>}
          {accepting?.id === entry.id && accepting.target === item.target && <form className="mt-3 space-y-3 border-t pt-3" onSubmit={(event) => { event.preventDefault(); submit({ action: 'recordAcceptance', ...accepting, outcome, notes }, 'QAT outcome recorded.'); }}><p className="break-all text-xs text-muted-foreground">For verified revision: {accepting.revision}</p><div><Label htmlFor={`outcome-${entry.id}-${item.target}`}>Outcome</Label><select id={`outcome-${entry.id}-${item.target}`} className="mt-1 block w-full rounded-md border bg-background p-2 text-sm" value={outcome} onChange={(event) => setOutcome(event.target.value)}><option value="accepted">Accepted</option><option value="changes_requested">Changes requested</option></select></div><div><Label htmlFor={`notes-${entry.id}-${item.target}`}>Test notes</Label><Textarea id={`notes-${entry.id}-${item.target}`} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} /></div><div className="flex gap-2"><Button type="submit" disabled={busy}>Save outcome</Button><Button type="button" variant="outline" onClick={() => setAccepting(null)} disabled={busy}>Cancel</Button></div></form>}
        </section>)}</div>
      </article>)}</div>}
    </div>
  );
}
