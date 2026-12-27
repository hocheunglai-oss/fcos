import React from 'react';
import { createRoot } from 'react-dom/client';
import { createHandoffReceiver, dialogAttempt, startupReviewPath } from './handoff.js';
import './outlook.css';

const root = createRoot(document.getElementById('root'));

function render({ file, message } = {}) {
  root.render(<main>
    <h1>Review NOM B filing</h1>
    {file && <>
      <p><strong>{file.name}</strong> · {file.kind === 'body' ? 'Email body' : 'PDF attachment'}</p>
      <dl>
        <dt>Reviewed PDF SHA-256</dt>
        <dd><code style={{ overflowWrap: 'anywhere' }}>{file.sha256}</code></dd>
      </dl>
    </>}
    <p role="status">NOM B filing is disabled in this environment.</p>
    {message && <p role="alert">{message}</p>}
  </main>);
}

async function start() {
  const origin = window.location.origin;
  const attempt = dialogAttempt(window.location.href, origin, startupReviewPath);
  const office = window.Office;
  if (!office || !origin.startsWith('https:')) throw new Error('Open this review in Outlook over HTTPS.');
  await office.onReady();
  if (!office.context.requirements.isSetSupported('DialogOrigin', '1.1')) {
    throw new Error('Outlook cannot verify the review dialog origin.');
  }
  const receive = createHandoffReceiver(origin, attempt);
  const send = type => office.context.ui.messageParent(JSON.stringify({ type, attempt }), { targetOrigin: origin });
  let readyTimer;
  function failed() {
    clearInterval(readyTimer);
    render({ message: 'Outlook could not transfer the reviewed PDF.' });
  }
  window.addEventListener('pagehide', () => clearInterval(readyTimer), { once: true });
  office.context.ui.addHandlerAsync(office.EventType.DialogParentMessageReceived, event => {
    void receive(event).then(value => {
      if (!value) return;
      if (value.mailboxToken) return failed();
      clearInterval(readyTimer);
      render({ file: value.file });
      send('received');
    }).catch(failed);
  }, result => {
    if (result.status !== office.AsyncResultStatus.Succeeded) return failed();
    readyTimer = setInterval(() => send('ready'), 1000);
    send('ready');
  });
}

render();
void start().catch(() => render({ message: 'Open this review from the Outlook pilot pane.' }));
