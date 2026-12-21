import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadStartupIdentity, verifyStartupIdentity } from './startupIdentity.js';
import { openFcosReview, startupReviewPath } from './handoff.js';
import './outlook.css';

const root = createRoot(document.getElementById('root'));
const ReviewSource = React.lazy(() => import('../outlook/HostedNomBReview.jsx'));

function Startup({ office, config }) {
  const [expiresAt, setExpiresAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!expiresAt) return;
    const timeout = setTimeout(() => setExpiresAt(0), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [expiresAt]);

  function assertCanRead() {
    if (Date.now() >= expiresAt) throw new Error('Verify the pilot mailbox again before continuing.');
  }

  async function verify() {
    setBusy(true);
    setError('');
    try { setExpiresAt(await verifyStartupIdentity(config)); }
    catch { setError('FCOS could not verify the dedicated Outlook pilot mailbox.'); }
    finally { setBusy(false); }
  }

  return <main>
    <h1>Nomination B</h1>
    <p role="status">NOM B filing is disabled in this environment.</p>
    {expiresAt ? <>
      <p role="status">Verified the dedicated Outlook pilot mailbox.</p>
      <React.Suspense fallback={<p role="status">Loading source review…</p>}>
        <ReviewSource office={office} assertCanRead={assertCanRead} filing={{ review: file => {
          assertCanRead();
          return openFcosReview(file, office, window.location.origin, null, startupReviewPath);
        } }} />
      </React.Suspense>
    </> : <button type="button" onClick={verify} disabled={busy}>Verify pilot mailbox</button>}
    {error && <p role="alert">{error}</p>}
  </main>;
}

function showStatus(message) {
  root.render(<main><h1>Nomination B</h1><p role="status">{message}</p></main>);
}

async function start() {
  const office = window.Office;
  if (!office || (await office.onReady()).host !== office.HostType.Outlook) {
    showStatus('Open this add-in from Outlook.');
    return;
  }
  root.render(<Startup office={office} config={await loadStartupIdentity()} />);
}

showStatus('Connecting to Outlook…');
void start().catch(() => showStatus('The Outlook pilot startup is unavailable.'));
