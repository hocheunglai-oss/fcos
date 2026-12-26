import React, { useEffect, useState } from 'react';
import { appClient } from '@/api/appClient';
import ContractRegister from '@/components/terms/ContractRegister';
import TermsTools from '@/components/terms/TermsTools';
import { Help, Comparison, ClauseDiscussion, Decision, DraftAction } from '@/components/terms/ReviewParts';

const button = 'rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40';
const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const card = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';

export default function TermsManagement() {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get('agreement') || ''),
    [versionId, setVersionId] = useState(''),
    [clauseId, setClauseId] = useState('');
  const [tab, setTab] = useState('Review'),
    [query, setQuery] = useState(''),
    [title, setTitle] = useState(''),
    [customer, setCustomer] = useState('');
  const [entity, setEntity] = useState('');
  const agreement = data?.agreements?.find((x) => x.id === selected);
  const version = agreement?.versions?.find((x) => x.id === versionId) || agreement?.versions?.[0];
  const clause = version?.clauses?.find((x) => x.id === clauseId) || version?.clauses?.[0];
  async function call(action, fields = {}, target = agreement) {
    setBusy(true);
    setError('');
    try {
      const payload = { action, ...fields };
      if (['create', 'reference', 'referenceDecision'].includes(action)) payload.requestId = crypto.randomUUID();
      if (target && action !== 'list')
        Object.assign(payload, { agreementId: target.id, revision: target.revision, requestId: crypto.randomUUID() });
      const response = await appClient.functions.invoke(
        action === 'list' ? 'termsReviewList' : 'termsManagement',
        payload,
        { cache: false },
      );
      if (response.data?.error) throw new Error(response.data.error);
      if (response.data?.agreements || response.data?.register) setData(response.data);
      return response.data;
    } catch (e) {
      setError(e.message || 'The request failed.');
      return null;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    call('list');
  }, []);
  if (data?.register) return <ContractRegister {...{data,call,error,busy}} />;
  if (!data) return <p role="status">{error || "Loading agreements…"}</p>;
  const upload = async (event, action = 'upload') => {
    const file = event.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    await call(action, { name: file.name, base64: btoa(binary) });
    event.target.value = '';
  };
  const filtered = (data?.agreements || []).filter((x) =>
    `${x.title} ${x.customer}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className="mx-auto max-w-[1600px] space-y-6 p-6 text-slate-900">
      <header style={{ backgroundColor: '#102d49' }} className="rounded-xl p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-sky-200">FCOS / Trading</p>
            <h1 className="mt-2 text-3xl font-semibold">T&amp;C Management</h1>
            <p className="mt-1 text-sm text-sky-100">Review customer agreements, decisions and negotiation history.</p>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              className="rounded-md border border-white/50 px-3 py-1 text-sm"
              disabled={busy}
              onClick={() => call('list')}
            >
              Refresh
            </button>
            <Help
              title="Workspace"
              rows={[
                ['Review', 'Compare customer wording with references and verify sources.'],
                ['Decision', 'Vincent records FC positions separately from AI suggestions.'],
                ['Discussion', 'Colleagues can discuss each clause and import selected correspondence.'],
                ['Outlook', 'Approved material becomes an unsent draft for the owner to review and send manually.'],
              ]}
            />
          </div>
        </div>
      </header>
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}{' '}
          <button className="underline" onClick={() => call('list')}>
            Refresh
          </button>
        </div>
      )}
      {!data ? (
        <p className="text-sm text-slate-500">{busy ? 'Loading agreements…' : 'Unable to load agreements.'}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="space-y-4">
            {(data.notifications || []).length > 0 && (
              <section className={card}>
                <h2 className="font-semibold">Alerts</h2>
                {data.notifications.map((n) => (
                  <button
                    key={n.id}
                    className="mt-2 block w-full rounded-lg bg-amber-50 p-3 text-left text-sm"
                    onClick={() => {
                      setSelected(n.agreementId);
                      setVersionId('');
                      setClauseId('');
                      setEntity('');
                    }}
                  >
                    {n.message}
                    <span className="mt-1 block text-xs text-slate-500">{n.createdAt}</span>
                  </button>
                ))}
              </section>
            )}
            <div className={card}>
              <h2 className="font-semibold">Agreements</h2>
              <input
                aria-label="Search agreements"
                className={`${input} mt-3`}
                placeholder="Search customer or agreement"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="mt-3 space-y-1">
                {filtered.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => {
                      setSelected(a.id);
                      setVersionId('');
                      setClauseId('');
                      setEntity('');
                    }}
                    className={`w-full rounded-lg p-3 text-left text-sm ${selected === a.id ? 'bg-sky-50 text-sky-900' : 'hover:bg-slate-50'}`}
                  >
                    <strong className="block">{a.title}</strong>
                    <span className="text-slate-500">{a.customer}</span>
                  </button>
                ))}
                {!filtered.length && <p className="py-4 text-sm text-slate-500">No agreements found.</p>}
              </div>
            </div>
            <form
              className={card}
              onSubmit={async (e) => {
                e.preventDefault();
                const result = await call('create', { title, customer, entities: [] }, null);
                if (result) {
                  setSelected(result.createdId || result.agreements[0]?.id || '');
                  setTab('Review');
                  setVersionId('');
                  setClauseId('');
                  setEntity('');
                  setTitle('');
                  setCustomer('');
                }
              }}
            >
              <h2 className="font-semibold">Start a review</h2>
              <p className="mt-1 text-xs text-slate-500">A provisional customer does not create an FCOS account.</p>
              <input
                className={`${input} mt-3`}
                required
                placeholder="Customer name"
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
              />
              <input
                className={`${input} mt-2`}
                required
                placeholder="Agreement title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button disabled={busy} className={`${button} mt-3 w-full`}>
                Create review
              </button>
            </form>
          </aside>
          {!agreement ? (
            <div className={`${card} flex min-h-80 items-center justify-center text-center text-slate-500`}>
              Select an agreement or start a new review.
            </div>
          ) : (
            <main className="min-w-0 space-y-4">
              <div className={card}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-sm text-sky-700">{agreement.customer}</p>
                    <h2 className="text-2xl font-semibold">{agreement.title}</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      Owner: {data.users?.find((u) => u.id === agreement.ownerId)?.name || 'Unassigned'} · Account
                      manager: {agreement.accountManager || 'Not linked'}
                    </p>
                  </div>
                  <label className={`${button} cursor-pointer`}>
                    Upload revision
                    <input type="file" className="hidden" onChange={upload} disabled={busy} />
                  </label>
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                  {[
                    'Review',
                    'History',
                    'Outputs',
                    'Entities',
                    'Lifecycle',
                    'Outlook',
                    'References',
                    'Files',
                    'Settings',
                  ].map((t) => (
                    <button
                      key={t}
                      onClick={() => setTab(t)}
                      className={`rounded-lg px-3 py-2 text-sm ${tab === t ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              {tab === 'Review' && (
                <>
                  <div className={`${card} flex flex-wrap gap-3`}>
                    <label className="text-sm">
                      Version
                      <select
                        className={`${input} mt-1`}
                        value={version?.id || ''}
                        onChange={(e) => {
                          setVersionId(e.target.value);
                          setClauseId('');
                        }}
                      >
                        {(agreement.versions || []).map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-sm">
                      Clause
                      <select
                        className={`${input} mt-1`}
                        value={clause?.id || ''}
                        onChange={(e) => setClauseId(e.target.value)}
                      >
                        {(version?.clauses || []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.number || c.id} · {c.title || c.text.slice(0, 58)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {data.manager && version && (
                      <button
                        className={`${button} self-end`}
                        disabled={busy}
                        onClick={() => call('review', { versionId: version.id })}
                      >
                        Vincent verifies extraction and redline baseline
                      </button>
                    )}
                    {version && (
                      <button
                        className={`${button} self-end`}
                        disabled={busy}
                        onClick={() => call('analyze', { versionId: version.id })}
                      >
                        Start analysis
                      </button>
                    )}
                  </div>
                  {clause ? (
                    <>
                      {version.diff && (
                        <details className={card}>
                          <summary>
                            Compare with previous version · {version.diff.needsReview.length} changes to review
                          </summary>
                          {version.diff.changes
                            .filter((c) => c.kind !== 'unchanged')
                            .map((c, n) => (
                              <div key={n} className="grid grid-cols-2 gap-3 border-b py-3 text-sm">
                                <strong className="col-span-2">{c.kind}</strong>
                                <p>
                                  {
                                    agreement.versions[agreement.versions.indexOf(version) + 1]?.clauses.find(
                                      (x) => x.id === c.previousId,
                                    )?.text
                                  }
                                </p>
                                <p>{version.clauses.find((x) => x.id === c.currentId)?.text}</p>
                              </div>
                            ))}
                        </details>
                      )}
                      {clause.requiresReview && <p role="alert">No verified finding. Manual review required.</p>}
                      <Comparison clause={clause} version={version} references={data.references} />
                      <Decision
                        key={`decision:${agreement.id}:${version.id}:${clause.id}`}
                        agreement={agreement}
                        version={version}
                        clause={clause}
                        manager={data.manager}
                        call={call}
                        busy={busy}
                      />
                      <ClauseDiscussion
                        key={`${agreement.id}:${version.id}:${clause.id}`}
                        agreement={agreement}
                        version={version}
                        clause={clause}
                        users={data.users || []}
                        call={call}
                        busy={busy}
                      />
                    </>
                  ) : (
                    <div className={card}>Upload a version to begin reviewing clauses.</div>
                  )}
                </>
              )}
              {tab === 'History' && (
                <div className={card}>
                  <h3 className="font-semibold">Chronological history</h3>
                  {(agreement.events || []).map((e) => (
                    <div key={e.id} className="border-b py-3 text-sm">
                      <strong>{e.type}</strong> · {data.users?.find((u) => u.id === e.userId)?.name || e.userId} ·{' '}
                      {e.createdAt}
                      <p className="whitespace-pre-wrap text-slate-600">
                        {e.text || e.subject || e.decision || e.risk}
                      </p>
                      {e.findings?.map((f, index) => (
                        <p key={index}>
                          {f.sourceId} · {f.reasoning}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              {(agreement.jobs || []).length > 0 && (
                <div className={card}>
                  <div className="flex justify-between">
                    <h3 className="font-semibold">Processing</h3>
                    <button className="text-sm text-sky-700 underline" disabled={busy} onClick={() => call('list')}>
                      Refresh status
                    </button>
                  </div>
                  {agreement.jobs.map((j) => (
                    <p key={j.id} className="mt-2 text-sm">
                      {j.type} · {j.status} · attempts: {j.attempts}
                    </p>
                  ))}
                </div>
              )}
              {tab === 'Outputs' && (
                <div className={card}>
                  <h3 className="font-semibold">Review outputs</h3>
                  <Help
                    title="Outputs"
                    rows={[
                      ['Internal', 'Review the report, comparison matrix and operations summary inside FC.'],
                      [
                        'Customer',
                        'Download and check the exact email, proposal and reconstructed redline before approval.',
                      ],
                      [
                        'Draft',
                        'Select approved attachments from the same version and entity. The owner sends manually from Outlook.',
                      ],
                    ]}
                  />
                  <p className="mt-1 text-sm text-slate-500">
                    Customer materials require management approval before external use.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {['report', 'matrix', 'summary', 'proposal', 'redline', 'email'].map((kind) => (
                      <button
                        key={kind}
                        className={button}
                        disabled={busy || !version}
                        onClick={() => call('generate', { versionId: version.id, entity, kind })}
                      >
                        Generate {kind}
                      </button>
                    ))}
                  </div>
                  <label className="mt-4 block text-sm">
                    Entity for output
                    <select className={input} value={entity} onChange={(e) => setEntity(e.target.value)}>
                      <option value="">Select entity</option>
                      {(agreement.entities || []).map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  {(agreement.outputs || []).map((o) => (
                    <div key={o.id} className="mt-3 flex items-center gap-3 text-sm">
                      {o.kind} · {o.entity || 'Common'} · {agreement.versions.find((v) => v.id === o.versionId)?.label}{' '}
                      ·{' '}
                      {o.approved
                        ? 'Approved'
                        : ['proposal', 'email', 'redline'].includes(o.kind)
                          ? 'Pending approval'
                          : 'Internal'}
                      <button
                        className="underline"
                        onClick={async () => {
                          const f = await call('download', { fileId: o.fileId });
                          if (!f) return;
                          const link = document.createElement('a');
                          link.href = 'data:application/octet-stream;base64,' + f.base64;
                          link.download = f.name;
                          link.click();
                        }}
                      >
                        Download for review
                      </button>
                      {o.approved && o.kind === 'email' && (
                        <DraftAction output={o} outputs={agreement.outputs || []} call={call} busy={busy} />
                      )}
                      {data.manager && !o.approved && ['proposal', 'email', 'redline'].includes(o.kind) && (
                        <button
                          className="text-sky-700 underline"
                          onClick={() => call('approveOutput', { outputId: o.id })}
                        >
                          Approve
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {tab === 'Entities' && (
                <div className={card}>
                  <h3 className="font-semibold">FC entities</h3>
                  <p className="mt-1 text-sm text-slate-500">
                    Acceptance and approval are tracked separately for each entity and version.
                  </p>
                  <ul className="mt-3 list-inside list-disc text-sm">
                    {(agreement.entities || []).map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                  <form
                    className="mt-4 flex gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await call('entities', { entities: [...(agreement.entities || []), entity] })) setEntity('');
                    }}
                  >
                    <input
                      className={input}
                      required
                      placeholder="Add entity"
                      value={entity}
                      onChange={(e) => setEntity(e.target.value)}
                    />
                    <button disabled={busy} className={button}>
                      Add
                    </button>
                  </form>
                </div>
              )}
              <TermsTools
                key={agreement.id + version?.id}
                tab={tab}
                data={data}
                agreement={agreement}
                version={version}
                call={call}
                busy={busy}
              />
            </main>
          )}
        </div>
      )}
    </div>
  );
}
