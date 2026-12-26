import React, { useState } from 'react';

const fields = {
  customer:'Counterparty', title:'Agreement', entity:'FC legal entity', effectiveDate:'Effective',
  expiryDate:'Expiry', noticeDays:'Notice days', renewalRule:'Renewal terms', sha256:'Signed PDF SHA-256'
};

export default function ContractRegister({data,call,error,busy}) {
  const [query,setQuery]=useState('');
  const [draft,setDraft]=useState(null);
  const [issue,setIssue]=useState('');
  async function review(event) {
    event.preventDefault();
    setIssue('');
    try {
      const form=new FormData(event.currentTarget);
      const source=JSON.parse(form.get('entry'));
      const file=form.get('pdf');
      if (!file.size || file.size>10485760) throw Error('Select a signed PDF up to 10 MB.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
      if (digest!==source.sha256) throw Error('The signed PDF differs from the reviewed version.');
      const entry={openEnded:source.openEnded===true};
      for (const key of Object.keys(fields)) {
        if (entry.openEnded && ['expiryDate','noticeDays'].includes(key)) {
          if (source[key]!=null) throw Error('Resolve conflicting expiry details.');
          continue;
        }
        if (key==='noticeDays' ? !Number.isInteger(source[key]) : typeof source[key]!=='string' || !source[key].trim())
          throw Error('Check '+fields[key]);
        entry[key]=source[key];
      }
      let binary='';
      for(let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
      setDraft({...entry,base64:btoa(binary)});
    } catch(e) {setIssue(e instanceof SyntaxError?'Paste the register JSON from your private review.':e.message);}
  }
  async function download(row) {
    const result=await call('signedCopy',{agreementId:row.agreementId,approvalId:row.approvalId});
    if (!result?.base64) return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0))],{type:'application/pdf'}));
    link.download='signed-agreement.pdf';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  const rows=data.register.filter(r=>[r.customer,r.title,r.entity].join(' ').toLowerCase().includes(query.toLowerCase()));
  const button='rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50';
  return <main className="mx-auto max-w-7xl space-y-5 p-6 text-slate-900">
    <h1 className="text-2xl font-semibold">Contract Register</h1>
    {(error||issue)&&<p role="alert">{issue||error}</p>}
    {data.reminders.map(n=><p key={n.id}>{n.title} · {n.message}</p>)}
    {data.manager&&<details className="rounded-lg border bg-white p-4">
      <summary>Register a signed agreement</summary>
      {!draft?<form onSubmit={review} className="mt-4 grid gap-3">
        <label>AI register entry (JSON)<textarea className="block w-full border" name="entry" required /></label>
        <label>Signed PDF <input type="file" name="pdf" accept=".pdf" required /></label>
        <button className={button}>Review entry</button>
      </form>:<section className="space-y-3 break-words py-3">
        {Object.entries(fields).map(([key,label])=><p key={key}><strong>{label}</strong> {draft[key]??(key==='expiryDate'?'Open-ended':'N/A')}</p>)}
        <button disabled={busy} onClick={()=>setDraft(null)}>Discard</button>{' '}
        <button disabled={busy} className={button} onClick={async()=>{if((await call('registerSigned',{...draft,confirmed:true}))?.register)setDraft(null);}}>Confirm signed version and save</button>
      </section>}
    </details>}
    <input className="w-full rounded border p-3" placeholder="Search counterparty, agreement or entity" aria-label="Search contracts" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="overflow-auto rounded-lg border bg-white"><table className="w-full text-left text-sm">
      <thead><tr>{['Counterparty / agreement','FC entity','Effective','Expiry','Notice deadline','Status','Evidence'].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r=><tr className="border-t" key={r.approvalId}>
        <td className="p-3"><strong>{r.customer}</strong><br/>{r.title}</td>
        <td className="p-3">{r.entity}</td><td className="p-3">{r.effectiveDate}</td>
        <td className="p-3">{r.expiryDate||(r.signedHash?'Open-ended':'Check dates')}</td>
        <td className="p-3">{r.noticeDate||'—'}<br/>{r.renewalRule}</td><td className="p-3">{r.status}</td>
        <td className="p-3">{!r.signedHash?'Check original':data.manager?<button disabled={busy} onClick={()=>download(r)}>Signed PDF</button>:'Signed'}</td>
      </tr>)}</tbody>
    </table>{!rows.length&&<p className="p-4">No matching agreements.</p>}</div>
  </main>;
}
