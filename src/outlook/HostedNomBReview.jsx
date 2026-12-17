import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { availablePdfs, prepareSource, readCurrent, revalidateSource } from './hostedSources.js';

GlobalWorkerOptions.workerSrc = workerUrl;
function Preview({ bytes, onRendered }) {
  const canvas = useRef(null);
  const [pdf, setPdf] = useState(null), [page, setPage] = useState(1), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const loading = getDocument({ data: new Uint8Array(bytes), enableXfa: false, disableAutoFetch: true, disableStream: true, useSystemFonts: true });
    loading.promise.then(doc => { if (active) { setPdf(doc); setPage(1); } }).catch(() => { if (active) setError('This PDF cannot be previewed.'); });
    return () => { active = false; void loading.destroy(); };
  }, [bytes]);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let active = true, cancel = () => {};
    pdf.getPage(page).then(p => {
      if (!active || !canvas.current) return;
      const base = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({ scale: Math.min(1.5, 1600 / base.width, 2400 / base.height) });
      const node = canvas.current; node.width = Math.ceil(viewport.width); node.height = Math.ceil(viewport.height);
      const context = node.getContext('2d'); if (!context) throw new Error('Canvas unavailable');
      const task = p.render({ canvas: node, canvasContext: context, viewport }); cancel = () => task.cancel();
      return task.promise.then(() => { if (active) onRendered(); });
    }).catch(e => { if (active && e?.name !== 'RenderingCancelledException') setError('This PDF page cannot be rendered.'); });
    return () => { active = false; cancel(); };
  }, [pdf, page, onRendered]);
  return <div><div><button type="button" disabled={!pdf || page === 1} onClick={() => setPage(p => p - 1)}>Previous page</button> <span>{pdf ? `Page ${page} of ${pdf.numPages}` : 'Loading PDF…'}</span> <button type="button" disabled={!pdf || page === pdf.numPages} onClick={() => setPage(p => p + 1)}>Next page</button></div>{error && <p role="alert">{error}</p>}<canvas ref={canvas} aria-label={`PDF page ${page}`} style={{ maxWidth: '100%', height: 'auto' }} /></div>;
}

export function HostedNomBReview({ filing, office = globalThis.Office }) {
  const [selected, setSelected] = useState(null), [source, setSource] = useState(null), [prepared, setPrepared] = useState(null);
  const [rendered, setRendered] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const generation = useRef(0);
  const clear = useCallback(() => { generation.current++; setPrepared(null); setRendered(false); setError(''); setBusy(false); }, []);
  useEffect(() => {
    const mailbox = office?.context?.mailbox;
    const event = office?.EventType?.ItemChanged;
    const changed = () => { clear(); setSelected(null); setSource(null); };
    if (mailbox?.addHandlerAsync && event) mailbox.addHandlerAsync(event, changed);
    return () => { generation.current++; if (mailbox?.removeHandlerAsync && event) mailbox.removeHandlerAsync(event, { handler: changed }); };
  }, [office, clear]);
  const read = async () => {
    clear(); setSelected(null); setSource(null); const token = generation.current; setBusy(true);
    try { const next = await readCurrent(office); if (token === generation.current) setSelected(next); }
    catch (e) { if (token === generation.current) setError(e.message); }
    finally { if (token === generation.current) setBusy(false); }
  };
  const preview = async () => {
    if (!source || !selected) return;
    clear(); const token = generation.current; setBusy(true);
    try { const next = await prepareSource(office, selected, source); if (token === generation.current) setPrepared(next); }
    catch (e) { if (token === generation.current) setError(e.message); }
    finally { if (token === generation.current) setBusy(false); }
  };
  const proceed = async () => {
    if (!prepared || !rendered || !filing?.review || busy) return;
    const token = generation.current; setBusy(true);
    try { const fresh = await revalidateSource(office, selected, prepared); if (token === generation.current) await filing.review(fresh); }
    catch (e) { if (token === generation.current) { setPrepared(null); setRendered(false); setError(e.message); } }
    finally { if (token === generation.current) setBusy(false); }
  };
  const markRendered = useCallback(() => setRendered(true), []);
  return <section aria-label="Review NOM B source">
    <button type="button" onClick={read} disabled={busy}>Read current email</button>
    {selected && <><h2>{selected.email.subject || '(No subject)'}</h2><fieldset disabled={busy}><legend>Choose one NOM B source</legend>
      <label><input type="radio" name="nom-b-source" checked={source?.kind === 'body'} disabled={!selected.email.text.trim()} onChange={() => { clear(); setSource({ kind: 'body' }); }} /> Email body</label><p>Outlook’s plain text, including quoted text, will be included. Images and formatting are omitted.</p>
      {availablePdfs(selected.email.attachments).map(a => <label key={a.id} style={{ display: 'block' }}><input type="radio" name="nom-b-source" checked={source?.kind === 'attachment' && source.id === a.id} onChange={() => { clear(); setSource({ kind: 'attachment', id: a.id }); }} /> {a.name}</label>)}
      <button type="button" disabled={!source} onClick={preview}>Preview selected NOM B</button></fieldset></>}
    {error && <p role="alert">{error}</p>}
    {prepared && <section aria-label="NOM B PDF preview"><h2>{prepared.name}</h2><Preview key={prepared.sha256} bytes={prepared.bytes} onRendered={markRendered} />{filing?.review && <button type="button" disabled={!rendered || busy} onClick={proceed}>Continue in FCOS</button>}</section>}
  </section>;
}
export default HostedNomBReview;
