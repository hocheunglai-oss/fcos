import React, { useEffect, useRef, useState } from 'react';

const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const button = 'rounded-lg bg-[#125dac] px-4 py-2 text-sm font-medium text-white disabled:opacity-40';
const card = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';

export function Help({ title, rows }) {
  const dialog = useRef(null),
    trigger = useRef(null);
  function close() {
    dialog.current?.close();
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="rounded-md border border-sky-200 bg-white px-2 py-1 text-xs font-medium text-sky-700"
        onClick={() => dialog.current?.showModal()}
      >
        ? {title} help
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${title}-help-title`}
        onClose={() => trigger.current?.focus()}
        className="m-auto w-[min(94%,540px)] rounded-xl border border-slate-300 p-6 shadow-2xl backdrop:bg-slate-900/50"
      >
        <div className="flex justify-between gap-4">
          <h2 id={`${title}-help-title`} className="text-lg font-semibold">
            {title}
          </h2>
          <button type="button" autoFocus onClick={close} aria-label="Close help">
            ✕
          </button>
        </div>
        <table className="mt-4 w-full text-left text-sm">
          <tbody>
            {rows.map(([label, explanation]) => (
              <tr key={label} className="border-b border-slate-100">
                <th scope="row" className="py-3 pr-4 align-top">
                  {label}
                </th>
                <td className="py-3">{explanation}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className={`${button} mt-5`} onClick={close}>
          Close
        </button>
      </dialog>
    </>
  );
}

const compareHelp = [
  ['Customer', 'Read the proposed wording alongside the reference excerpts.'],
  [
    'References',
    'Matches are taken from the assessment and require source verification. Missing matches are not proof that no equivalent exists.',
  ],
  ['FC preferred', 'Only approved FC positions are official guidance; pending positions are not policy.'],
  ['AI assessment', 'Check the source and related clauses before recording a decision.'],
];
export function Comparison({ clause, version, references }) {
  const assessment = clause.assessment;
  const matches = Array.isArray(assessment?.references) ? assessment.references : [];
  function sourceLabel(id) {
    const [kind, clauseId] = (id || '').replace(/^gap:/,'').split(':');
    for (const r of references || []) {
      if (
        r.kind !== (kind === 'position' ? 'bimco' : kind) ||
        (assessment?.sourceEditions?.[r.kind] && assessment.sourceEditions[r.kind] !== r.id)
      )
        continue;
      const c = r.clauses?.find((x) => x.id === clauseId);
      if (c) return `${r.name} · ${c.number || c.id}${c.title ? ` ${c.title}` : ''}`;
    }
    return id || kind || 'Unknown source';
  }
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Clause comparison</p>
          <h3 className="mt-1 text-lg font-semibold">
            {clause.number} {clause.title}
          </h3>
        </div>
        <Help title="Comparison" rows={compareHelp} />
      </div>
      <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Verify extracted wording and every cited source against the original document before relying on this comparison.
      </p>
      <div className="mt-4 overflow-x-auto">
        <div className="grid min-w-[960px] grid-cols-4 gap-3">
          {[
            ['Customer wording', null],
            ['BIMCO 2018', 'bimco:'],
            ['FC GTC', 'gtc:'],
            ['FC preferred BIMCO', 'position:'],
          ].map(([label, prefix], index) => {
            const found = matches.filter((r) => r.sourceId?.startsWith(prefix));
            return (
              <article
                key={label}
                className={`min-w-0 rounded-lg border border-slate-200 border-t-4 p-4 ${index === 0 ? 'border-t-sky-700' : index === 3 ? 'border-t-emerald-600' : 'border-t-slate-400'}`}
              >
                <h4 className="font-semibold">{label}</h4>
                {!prefix ? (
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm">{clause.text}</p>
                ) : found.length ? (
                  found.map((r, i) => (
                    <div key={`${r.sourceId}-${i}`} className="mt-3 text-sm">
                      <strong className="text-xs text-slate-500">{sourceLabel(r.sourceId)}</strong>
                      <p className="mt-1 whitespace-pre-wrap break-words">{r.quote}</p>
                    </div>
                  ))
                ) : (
                  <p className="mt-3 text-sm text-slate-500">
                    {prefix === 'position:'
                      ? 'Pending: no approved position linked.'
                      : 'No equivalent linked for this assessment.'}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </div>
      <div className="mt-4 rounded-lg border border-sky-100 bg-sky-50 p-4">
        <h4 className="font-semibold">
          AI assessment{' '}
          {assessment?.risk && (
            <span className="ml-2 rounded-full bg-red-100 px-2 py-1 text-xs text-red-800">{assessment.risk}</span>
          )}
        </h4>
        <p className="mt-2 whitespace-pre-wrap text-sm">{assessment?.reasoning || 'No assessment available.'}</p>
        {assessment?.wording && (
          <p className="mt-3 whitespace-pre-wrap text-sm">
            <strong>Suggested wording</strong>
            <br />
            {assessment.wording}
          </p>
        )}
      </div>
      <div className="mt-5">
        <h4 className="font-semibold">Potentially missing protections</h4>
        {version?.gaps?.length ? (
          <ul className="mt-2 space-y-2">
            {version.gaps.map((gap, i) => (
              <li key={`${gap.sourceId}-${i}`} className="rounded-lg bg-amber-50 p-3 text-sm">
                <strong>{sourceLabel(gap.sourceId)}</strong>
                <p>{gap.reasoning}</p>
                <p className="mt-1 whitespace-pre-wrap text-slate-600">{gap.quote}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-slate-500">
            No missing protections reported. Review the source for completeness.
          </p>
        )}
      </div>
    </section>
  );
}

export function ClauseDiscussion({ agreement, version, clause, users, call, busy }) {
  const [text, setText] = useState(''),
    [replyTo, setReplyTo] = useState(''),
    [mentions, setMentions] = useState([]);
  const events = (agreement.events || []).filter(
    (e) => e.type === 'comment' && e.versionId === version.id && e.clauseId === clause.id,
  );
  return (
    <section className={card}>
      <div className="flex justify-between">
        <h3 className="font-semibold">Internal discussion</h3>
        <Help
          title="Discussion"
          rows={[
            ['Visibility', 'All authorised T&C colleagues can read this discussion and imported correspondence.'],
            ['Replies', 'Replies stay attached to this clause and version.'],
            ['Mentions', 'Select colleagues to notify when posting.'],
          ]}
        />
      </div>
      {(agreement.messages || [])
        .filter((m) => m.versionId === version.id && m.clauseIds.includes(clause.id))
        .map((m) => (
          <details key={m.id} className="my-3 border p-3">
            <summary>
              Customer correspondence · {m.subject} · {m.sentAt}
            </summary>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </details>
        ))}
      {events.length ? (
        <ol className="mt-4 space-y-3">
          {events.map((e) => (
            <li key={e.id} className="border-l-2 border-sky-200 pl-3 text-sm">
              <strong>{users.find((u) => u.id === e.userId)?.name || e.userId}</strong> · <time>{e.createdAt}</time>
              {e.replyTo && <span className="text-slate-500"> · reply to {e.replyTo}</span>}
              <p className="mt-1 whitespace-pre-wrap">{e.text}</p>
              <button type="button" className="mt-1 text-sky-700 underline" onClick={() => setReplyTo(e.id)}>
                Reply
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-slate-500">No comments on this clause yet.</p>
      )}
      <form
        className="mt-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await call('comment', {
              versionId: version.id,
              clauseId: clause.id,
              text,
              replyTo: replyTo || undefined,
              mentions,
            })
          ) {
            setText('');
            setReplyTo('');
            setMentions([]);
          }
        }}
      >
        {replyTo && (
          <p className="mb-2 text-sm">
            Replying to {replyTo}{' '}
            <button type="button" className="text-sky-700 underline" onClick={() => setReplyTo('')}>
              Cancel
            </button>
          </p>
        )}
        <textarea
          className={input}
          required
          placeholder="Add an internal comment"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <label className="mt-2 block text-sm">
          Mention colleagues
          <select
            multiple
            className={`${input} mt-1`}
            value={mentions}
            onChange={(e) => setMentions(Array.from(e.target.selectedOptions, (o) => o.value))}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <button disabled={busy} className={`${button} mt-3`}>
          Post comment
        </button>
      </form>
    </section>
  );
}

export function Decision({ agreement, version, clause, manager, call, busy }) {
  const [entity, setEntity] = useState('');
  const current = [...(agreement.decisions || [])]
    .reverse()
    .find((d) => d.versionId === version.id && d.clauseId === clause.id && (d.entity || '') === entity);
  const [form, setForm] = useState({});
  useEffect(() => {
    setForm({
      risk: current?.risk || '',
      decision: current?.decision || 'negotiate',
      rationale: current?.rationale || '',
      wording: current?.wording || '',
      explanation: current?.explanation || '',
      fallback: current?.fallback || '',
    });
  }, [current, entity]);
  return (
    <section className={card}>
      <div className="flex justify-between">
        <h3 className="font-semibold">FC assessment</h3>
        <Help
          title="FC decision"
          rows={[
            ['Decision', 'Accept, negotiate or reject the customer wording.'],
            ['Private', 'Internal rationale and fallback are confidential.'],
            ['Customer-facing', 'Approved wording and explanation may be used in external drafts.'],
          ]}
        />
      </div>
      <label className="mt-3 block text-sm">
        Applies to
        <select className={`${input} mt-1`} value={entity} onChange={(e) => setEntity(e.target.value)}>
          <option value="">Common wording</option>
          {(agreement.entities || []).map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          call('decision', { versionId: version.id, clauseId: clause.id, entity: entity || undefined, ...form });
        }}
      >
        <fieldset disabled={!manager || busy} className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="text-sm">
            Risk rating
            <input
              className={input}
              value={form.risk || ''}
              onChange={(e) => setForm({ ...form, risk: e.target.value })}
            />
          </label>
          <label className="text-sm">
            Decision
            <select
              className={input}
              value={form.decision || 'negotiate'}
              onChange={(e) => setForm({ ...form, decision: e.target.value })}
            >
              <option value="accept">Accept</option>
              <option value="negotiate">Negotiate</option>
              <option value="reject">Reject</option>
            </select>
          </label>
          {[
            ['rationale', 'Internal rationale · private'],
            ['fallback', 'Fallback · private'],
            ['wording', 'Proposed wording · external'],
            ['explanation', 'Customer explanation · external'],
          ].map(([k, label]) => (
            <label key={k} className="text-sm">
              {label}
              <textarea
                className={input}
                value={form[k] || ''}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
        {manager ? (
          <button disabled={busy} className={`${button} mt-3`}>
            Save decision
          </button>
        ) : (
          <p className="mt-3 text-sm text-slate-500">Only Vincent can change this assessment.</p>
        )}
      </form>
    </section>
  );
}

export function DraftAction({ output, outputs, call, busy }) {
  const [selected, setSelected] = useState([]);
  const eligible = outputs.filter(
    (o) =>
      ['proposal', 'redline'].includes(o.kind) &&
      o.approved &&
      o.fileId &&
      o.id !== output.id &&
      o.versionId === output.versionId &&
      o.entity === output.entity,
  );
  return (
    <div className="mt-2 rounded-lg border border-slate-200 p-3">
      <p className="text-xs text-slate-600">Select approved attachments for this version and entity.</p>
      {eligible.map((o) => (
        <label key={o.id} className="mr-3 mt-2 inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={selected.includes(o.fileId)}
            onChange={(e) =>
              setSelected(e.target.checked ? [...selected, o.fileId] : selected.filter((id) => id !== o.fileId))
            }
          />
          {o.kind}
        </label>
      ))}
      {!eligible.length && <p className="mt-2 text-xs text-slate-500">No other approved attachments available.</p>}
      <button
        type="button"
        className={`${button} mt-3 block`}
        disabled={busy}
        onClick={() => call('draft', { outputId: output.id, attachmentIds: selected })}
      >
        Create unsent draft
      </button>
    </div>
  );
}
