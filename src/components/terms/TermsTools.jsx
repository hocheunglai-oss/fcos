import React, { useRef, useState } from 'react';
import { Help as HelpTable } from './ReviewParts';

import PositionQueue from './PositionQueue';
import { positionPriority } from './positionPriority.js';
import { positionDraft } from './positionDraft.js';

const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const button = 'rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40';
const card = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';
const fields = (e) => Object.fromEntries(new FormData(e.currentTarget).entries());

function Help({ title, children }) {
  return <HelpTable title={title} rows={[['Guidance', children]]} />;
}

export default function TermsTools({ tab, data, agreement, version, call, busy }) {
  const [mail, setMail] = useState([]),
    [accounts, setAccounts] = useState([]),
    [kind, setKind] = useState('gtc');
  const [referenceId, setReferenceId] = useState(''),
    [refClause, setRefClause] = useState('');
  const [draftId, setDraftId] = useState('');
  const reference = data.references?.find((r) => r.id === referenceId) || data.references?.[0];
  const [tier, setTier] = useState(1);
  const priorities = positionPriority(data.manager, reference, agreement, version);
  const edits = useRef(new Map());
  const draft = data.manager && positionDraft(reference, refClause);
  const initial = draft && (edits.current.get(draft.key) ?? draft.values);
  async function upload(event, action, extra = {}) {
    const file = event.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    await call(action, { name: file.name, base64: btoa(binary), ...extra }, action === 'reference' ? null : agreement);
    event.target.value = '';
  }
  async function download(id) {
    const result = await call('download', { fileId: id });
    if (!result?.base64) return;
    const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes]));
    const a = document.createElement('a');
    a.href = url;
    a.download = result.name || 'document';
    a.click();
    URL.revokeObjectURL(url);
  }
  if (tab === 'References')
    return (
      <div className={card}>
        <h3 className="font-semibold">
          Reference library{' '}
          <Help title="Reference library">
            Published FC positions are official guidance. Drafts and the blank election sheet are not approved policy.
            Past assessments remain tied to their original editions.
          </Help>
        </h3>
        <div className="mt-4 flex gap-2">
          <select
            aria-label="Reference edition"
            className={input}
            value={reference?.id || ''}
            onChange={(e) => {
              setTier(1);
              setReferenceId(e.target.value);
              setRefClause('');
            }}
          >
            {(data.references || []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.kind}
              </option>
            ))}
          </select>
        </div>
        {reference && (
          <>
            {priorities && <PositionQueue rows={priorities} customer={agreement.customer} selected={refClause}
              tier={tier} filter={setTier} select={setRefClause} />}
            <select
              aria-label="Reference clause"
              className={`${input} mt-3`}
              value={refClause}
              onChange={(e) => setRefClause(e.target.value)}
            >
              <option value="">Select a clause</option>
              {(reference.clauses || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.number || c.id} · {c.title || c.text.slice(0, 58)}
                </option>
              ))}
            </select>
            {reference.clauses
              ?.filter((c) => c.id === refClause)
              .map((c) => (
                <div key={c.id} className="mt-3 text-sm">
                  <p className="whitespace-pre-wrap">{c.text}</p>
                  <div className="mt-3 rounded-lg bg-sky-50 p-3">
                    <strong>AI proposal · pending Vincent's approval</strong>
                    <p>{c.assessment?.reasoning || 'No proposal available.'}</p>
                    {c.assessment?.wording && <p className="mt-2 whitespace-pre-wrap">{c.assessment.wording}</p>}
                    {(c.assessment?.references || []).map((r, i) => (
                      <p key={i} className="mt-2">
                        {r.sourceId}: {r.quote}
                      </p>
                    ))}
                  </div>
                  <p className="mt-2 text-amber-800">Verify the original source before approving this position.</p>
                </div>
              ))}
            {(reference.positions || [])
              .filter((p) => p.clauseId === refClause)
              .map((p, i) => (
                <div key={i} className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm">
                  <strong>Approved position</strong>
                  <p className="whitespace-pre-wrap">{p.wording}</p>
                  <p>Minimum: {p.minimum}</p>
                  <p>Fallback: {p.fallback}</p>
                </div>
              ))}
            {draft && (
              <form
                key={draft.key}
                onChange={(e) => edits.current.set(draft.key, fields(e))}
                className="mt-4 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  call(
                    'referenceDecision',
                    { referenceId: reference.id, revision: reference.revision, clauseId: refClause, ...fields(e) },
                    null,
                  );
                }}
              >
                <h4 className="font-medium">Publish FC position</h4>
                <p className="text-sm text-slate-600">
                  {draft.approved ? 'Starting from the latest approved position.' : 'Review and edit the proposal before approval.'}
                  {' '}Edits stay here while you switch clauses. Changing agreements or versions, or reloading, discards unpublished edits.
                </p>
                {[
                  ['wording', 'Preferred wording', 5],
                  ['minimum', 'Minimum protection', 3],
                  ['fallback', 'Fallback', 3],
                ].map(([name, label, rows]) => (
                  <label key={name} className="block text-sm font-medium">
                    {label}
                    <textarea
                      required
                      name={name}
                      defaultValue={initial[name]}
                      rows={rows}
                      className={input}
                      placeholder={label}
                    />
                  </label>
                ))}
                <button type="submit" disabled={busy} className={button}>
                  Approve position
                </button>
              </form>
            )}
          </>
        )}
        {data.manager && (
          <div className="mt-5 border-t pt-4">
            <h4 className="font-medium">Upload an edition</h4>
            <select
              className={`${input} mt-2`}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              aria-label="Reference type"
            >
              <option value="gtc">FC GTC</option>
              <option value="bimco">BIMCO</option>
              <option value="election">Election sheet</option>
            </select>
            <input type="file" className="mt-2 text-sm" onChange={(e) => upload(e, 'reference', { kind })} />
          </div>
        )}
      </div>
    );
  if (tab === 'Lifecycle')
    return (
      <div className="space-y-4">
        <section className={card}>
          <h3 className="font-semibold">
            Entity acceptance and dates{' '}
            <Help title="Acceptance">
              Written acceptance, management approval and the effective date are separate requirements for each entity.
              Ambiguous evidence remains pending.
            </Help>
          </h3>
          <div className="mt-3 text-sm">
            {(agreement.approvals || []).map((a, i) => (
              <p key={a.id || i}>
                <strong>{a.entity}</strong> · {agreement.versions.find((v) => v.id === a.versionId)?.label} ·{' '}
                {agreement.active?.some((p) => p.id === a.id) ? 'Active' : 'Approved'} · Effective {a.effectiveDate} ·
                Expiry {a.expiryDate || 'Open'} · Notice {a.noticeDate || 'Review manually'}
              </p>
            ))}
          </div>
          <label className="mt-4 block text-sm">
            Upload acceptance evidence
            <input type="file" className="mt-2 block" onChange={(e) => upload(e, 'evidence')} />
          </label>
          {(agreement.checks || []).map((c, i) => (
            <p key={c.id || i} className="mt-2 text-sm">
              Evidence check: {c.entity} · {c.result} · {c.reason} · {c.dates}
            </p>
          ))}
          {data.manager && (
            <form
              className="mt-4 grid gap-2 md:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const f = fields(e);
                delete f.action;
                call(e.nativeEvent.submitter.value, f);
              }}
            >
              <select name="entity" required className={input}>
                <option value="">Select entity</option>
                {(agreement.entities || []).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <select name="versionId" required className={input}>
                <option value="">Select version</option>
                {(agreement.versions || []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
              <select name="evidenceId" required className={input}>
                <option value="">Select evidence</option>
                {(agreement.files || [])
                  .filter((f) => ['evidence', 'attachment'].includes(f.kind))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} · {f.id.slice(0, 8)}
                    </option>
                  ))}
              </select>
              <label className="text-sm">
                Effective date
                <input className={input} type="date" name="effectiveDate" required />
              </label>
              <label className="text-sm">
                Expiry date
                <input className={input} type="date" name="expiryDate" />
              </label>
              <input name="noticeDays" type="number" min="0" className={input} placeholder="Notice days" />
              <input name="renewalRule" className={input} placeholder="Verified renewal rule" />
              <textarea name="justification" className={input} placeholder="Justification or review notes" />
              <div className="flex gap-2">
                <button name="action" value="verifyEvidence" formNoValidate className={button} disabled={busy}>
                  Check evidence
                </button>
                <button name="action" value="accept" className={button} disabled={busy}>
                  Confirm acceptance
                </button>
              </div>
            </form>
          )}
        </section>
        <section className={card}>
          <h3 className="font-semibold">
            Renewal review{' '}
            <Help title="Renewal">
              Record the recommended action and supporting correspondence. Vincent must approve renewal, renegotiation
              or termination. Active deadlines continue during a proposed amendment.
            </Help>
          </h3>
          {(agreement.renewals || []).map((r, i) => (
            <p className="mt-2 text-sm" key={r.id || i}>
              {r.entity} · {r.decision} · {r.text}
            </p>
          ))}
          <form
            className="mt-3 grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const f = fields(e);
              call(data.manager ? 'renewal' : 'recommend', f);
            }}
          >
            <select name="entity" required className={input}>
              <option value="">Select entity</option>
              {(agreement.entities || []).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select name="versionId" required className={input}>
              <option value="">Select version</option>
              {(agreement.versions || []).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <select name="decision" className={input}>
              <option value="renew">Renew</option>
              <option value="renegotiate">Renegotiate</option>
              <option value="terminate">Terminate</option>
            </select>
            <textarea name="text" className={input} placeholder="Reason and evidence" required />
            <button className={button} disabled={busy}>
              Record renewal review
            </button>
          </form>
        </section>
      </div>
    );
  if (tab === 'Outlook')
    return (
      <div className="space-y-4">
        <section className={card}>
          <h3 className="font-semibold">
            Selective correspondence import{' '}
            <Help title="Outlook import">
              Choose an authorised mailbox and select a message to import. Imported messages become visible to
              authorised T&amp;C colleagues. Select a clause to link it to the review.
            </Help>
          </h3>
          <form
            className="mt-3 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const scope = fields(e);
              const r = await call('mailSearch', scope);
              setMail((r?.messages || []).map((m) => ({ ...m, mailbox: scope.mailbox })));
            }}
          >
            <select className={input} name="mailbox" required>
              <option value="">Select mailbox</option>
              {(data.mailboxes || []).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input name="query" className={input} placeholder="Search messages" />
            <button className={button} disabled={busy}>
              Search
            </button>
          </form>
          {mail.map((m) => (
            <form
              key={m.id}
              className="mt-3 rounded-lg bg-slate-50 p-3 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                call('importMail', {
                  mailbox: m.mailbox,
                  messageId: m.id,
                  versionId: version?.id,
                  clauseIds: new FormData(e.currentTarget).getAll('clauseId').filter(Boolean),
                });
              }}
            >
              <strong>{m.subject}</strong>
              <p>
                {m.from} · {m.receivedDateTime}
              </p>
              <p className="text-slate-500">{m.mailbox}</p>
              {version && (
                <button
                  type="button"
                  className="my-2 font-medium text-sky-700 underline"
                  disabled={busy}
                  onClick={async () => {
                    const result = await call('suggestMail', {
                      mailbox: m.mailbox,
                      messageId: m.id,
                      versionId: version.id,
                    });
                    if (result)
                      setMail((rows) =>
                        rows.map((row) => (row.id === m.id ? { ...row, suggestions: result.suggestedIds } : row)),
                      );
                  }}
                >
                  Suggest clause links with AI
                </button>
              )}
              <p className="text-xs">
                Only this message and the selected agreement text are used for suggestions. Check the links before
                importing.
              </p>
              {m.suggestions && <p>{m.suggestions.length} suggested · adjust below</p>}
              <select
                key={JSON.stringify(m.suggestions)}
                defaultValue={m.suggestions || []}
                multiple
                aria-label="Link one or more clauses"
                name="clauseId"
                className={`${input} mt-2`}
              >
                {(version?.clauses || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.number || c.id} · {c.title || c.text.slice(0, 58)}
                  </option>
                ))}
              </select>
              <button className={`${button} mt-2`} disabled={busy}>
                Import selected message
              </button>
            </form>
          ))}
        </section>
        <section className={card}>
          <h3 className="font-semibold">
            Draft and sent tracking{' '}
            <Help title="Outlook handoff">
              An approved output creates an unsent draft for the owner. The owner sends it manually. Tracking checks the
              sent copy and never resends it.
            </Help>
          </h3>
          <h4 className="mt-4 font-semibold">Imported and tracked correspondence</h4>
          {(agreement.messages || []).map((m) => (
            <details key={m.id} className="my-3 rounded border p-3 text-sm">
              <summary>
                {m.subject} · {m.from} · {m.sentAt || m.receivedAt}
              </summary>
              <p>To / CC · {m.recipients.join(', ')}</p>
              <p>Evidence · {m.evidenceId?.slice(0, 8)}</p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </details>
          ))}
          {(agreement.drafts || []).map((d) => (
            <div key={d.id} className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">
              <strong>{d.status}</strong> · {d.mailbox} · {d.createdAt}{' '}
              {d.changed && <strong className="text-red-700">Sent copy differs from approved material</strong>}
              <button className="ml-3 text-sky-700 underline" onClick={() => setDraftId(d.id)}>
                Select draft
              </button>
            </div>
          ))}
          <p className="mt-2 text-sm">
            Create a draft from an approved output in the Outputs tab. Enter a tracked draft ID to check its sent copy
            or link a message manually.
          </p>
          <input
            value={draftId}
            onChange={(e) => setDraftId(e.target.value)}
            className={`${input} mt-3`}
            placeholder="Draft ID"
          />
          <button className={`${button} mt-2`} disabled={busy || !draftId} onClick={() => call('track', { draftId })}>
            Check sent item
          </button>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              call('reconcile', { draftId, ...fields(e) });
            }}
          >
            <input name="messageId" required className={input} placeholder="Actual sent message ID" />
            <button disabled={busy || !draftId} className={button}>
              Link sent item
            </button>
          </form>
        </section>
      </div>
    );
  if (tab === 'Settings')
    return (
      <div className={card}>
        <h3 className="font-semibold">
          Account and ownership{' '}
          <Help title="Account linking">
            Confirm the account identity before linking. Matching by customer name alone does not merge records. Account
            manager and negotiation owner are independent.
          </Help>
        </h3>
        <form
          className="mt-4 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await call('searchAccounts', fields(e), null);
            if (r) setAccounts(r.accounts || []);
          }}
        >
          <input name="query" className={input} placeholder="Search FCOS accounts" required />
          <button className={button} disabled={busy}>
            Search
          </button>
        </form>
        {accounts.map((a) => (
          <div key={a.id} className="mt-2 flex items-center justify-between text-sm">
            {a.name} · {a.accountManager || 'No account manager'}
            <button className="text-sky-700 underline" onClick={() => call('link', { accountId: a.id })}>
              Link account
            </button>
          </div>
        ))}
        {data.manager && (
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              call('assign', fields(e));
            }}
          >
            <select name="ownerId" className={input} required>
              <option value="">Select negotiation owner</option>
              {(data.users || []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
            <button className={button} disabled={busy}>
              Reassign
            </button>
          </form>
        )}
      </div>
    );
  if (tab === 'Files')
    return (
      <div className={card}>
        <h3 className="font-semibold">Files</h3>
        {(agreement.files || []).map((f) => (
          <div key={f.id} className="mt-2 flex justify-between text-sm">
            {f.name} · {f.kind}
            <button className="text-sky-700 underline" onClick={() => download(f.id)}>
              Download
            </button>
          </div>
        ))}
      </div>
    );
  return null;
}
