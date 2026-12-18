import React from 'react';
import { Help } from './ReviewParts';
import { tiers } from './positionPriority';

export default function PositionQueue({ rows, customer, selected, tier, filter, select }) {
  const critical = rows.filter(r => r.group.tier === 1);
  const pending = critical.filter(r => !r.approved);
  const current = rows.find(r => r.clause.id === selected);
  const next = pending.find(r => r.rank > (current?.rank || 0)) || pending[0];
  const visible = rows.filter(r => !tier || r.group.tier === tier);
  return (
    <section aria-label="BIMCO review priorities" className="mt-4 rounded-xl border border-slate-200 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="font-semibold">Review priorities · {customer}{' '}
          <Help title="Review priorities" rows={[
            ['Order', 'Draft negotiation guidance ranked by potential loss, urgency and dependencies. Address any safety or sanctions concern immediately.'],
            ['Critical', 'Review these positions before the first counterproposal. Selecting a row only opens its draft.'],
            ['Other tiers', 'Review High during negotiation and Supporting before signature. Use Conditional only for applicable alternatives.'],
            ['Approval', 'Approval publishes a reusable FC position for this BIMCO edition. It does not accept the customer agreement. Record departures separately.'],
          ]} />
        </h4>
        <span className="font-semibold text-red-800">{critical.length - pending.length} of {critical.length} critical positions approved</span>
      </div>
      <div className="my-3 flex flex-wrap gap-2">
        {tiers.map((name, i) => (
          <button type="button" key={name} aria-pressed={tier === i} onClick={() => filter(i)}
            className={`rounded-lg px-3 py-2 font-medium ${tier === i ? (i === 1 ? 'bg-red-800 text-white' : 'bg-slate-900 text-white') : 'bg-slate-100 text-slate-800'}`}>
            {name} ({i ? rows.filter(r => r.group.tier === i).length : rows.length})
          </button>
        ))}
      </div>
      <div className="max-h-60 overflow-auto rounded-lg border">
        {visible.map(({ clause, rank, group, approved }) => (
          <button key={clause.id} type="button" aria-pressed={selected === clause.id} onClick={() => select(clause.id)}
            className={`flex w-full flex-wrap items-center gap-2 border-b p-2 text-left hover:bg-slate-100 ${selected === clause.id ? 'bg-sky-100' : ''}`}>
            <span className={group.tier === 1 ? 'font-semibold text-red-800' : 'text-slate-600'}>#{rank} {tiers[group.tier]}</span>
            <strong>{clause.number || clause.id}</strong>
            <span className="flex-1">{group.title}</span>
            <span>{approved ? 'Approved' : 'Draft'}</span>
          </button>
        ))}
      </div>
      {next && <button type="button" className="mt-3 font-semibold text-sky-800 underline"
        onClick={() => { filter(1); select(next.clause.id); }}>Review {current ? 'next' : 'first'} critical draft · #{next.rank}</button>}
      {current && <div className={`mt-3 rounded-lg p-3 ${current.group.tier === 1 ? 'bg-red-50 text-red-950' : 'bg-slate-50'}`}>
        <strong>#{current.rank} · {tiers[current.group.tier]} · {current.group.title}</strong>
        <p>Customer clauses · {current.group.refs}</p><p className="mt-2">{current.group.note}</p>
      </div>}
      <p className="mt-2 text-slate-600">Approval publishes FC guidance for this edition. Customer acceptance is separate.</p>
    </section>
  );
}
