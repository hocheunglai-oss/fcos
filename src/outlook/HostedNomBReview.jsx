import React, { useCallback, useEffect, useRef, useState } from 'react';
import { availablePdfs, prepareSource, readCurrent, revalidateSource } from './hostedSources.js';

const Preview = React.lazy(() => import('./PdfPreview.jsx'));
class PreviewError extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p role="alert">The PDF preview could not be loaded. Try again.</p> : this.props.children; }
}

export function HostedNomBReview({ filing, office = globalThis.Office, assertCanRead }) {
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
    try { assertCanRead?.(); const next = await readCurrent(office); if (token === generation.current) setSelected(next); }
    catch (e) { if (token === generation.current) setError(e.message); }
    finally { if (token === generation.current) setBusy(false); }
  };
  const preview = async () => {
    if (!source || !selected) return;
    clear(); const token = generation.current; setBusy(true);
    try { assertCanRead?.(); const next = await prepareSource(office, selected, source); if (token === generation.current) setPrepared(next); }
    catch (e) { if (token === generation.current) setError(e.message); }
    finally { if (token === generation.current) setBusy(false); }
  };
  const proceed = async () => {
    if (!prepared || !rendered || !filing?.review || busy) return;
    const token = generation.current; setBusy(true);
    try { assertCanRead?.(); const fresh = await revalidateSource(office, selected, prepared); if (token === generation.current) await filing.review(fresh); }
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
    {prepared && <section aria-label="NOM B PDF preview"><h2>{prepared.name}</h2><PreviewError key={prepared.sha256}><React.Suspense fallback={<p role="status">Loading PDF preview…</p>}><Preview bytes={prepared.bytes} onRendered={markRendered} /></React.Suspense></PreviewError>{filing?.review && <button type="button" disabled={!rendered || busy} onClick={proceed}>Continue in FCOS</button>}</section>}
  </section>;
}
export default HostedNomBReview;
