import React, { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;
export default function Preview({ bytes, onRendered }) {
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
