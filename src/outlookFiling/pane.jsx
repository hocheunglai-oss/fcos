import React from 'react';
import { createRoot } from 'react-dom/client';
import HostedNomBReview from '../outlook/HostedNomBReview.jsx';
import { openFcosReview } from './handoff.js';
import { readFilingAvailability } from './api.js';
import { acquirePilotMailboxToken } from './mailboxToken.js';
import './outlook.css';

const root=createRoot(document.getElementById('root'));
const showMessage=message=>root.render(<main><h1>Nomination B</h1><p role="status">{message}</p></main>);
showMessage('Connecting to Outlook…');

async function start() {
  if (!window.Office) throw new Error('Open this add-in from Outlook.');
  const host=await window.Office.onReady();
  if (host.host!==window.Office.HostType.Outlook) throw new Error('Open this add-in from Outlook.');
  const review=async file=>{
    const availability=await readFilingAvailability();
    const token=availability?.mailboxAuth ? await acquirePilotMailboxToken(availability.mailboxAuth) : null;
    return openFcosReview(file,window.Office,window.location.origin,token);
  };
  root.render(<main>
    <h1>Nomination B</h1>
    <HostedNomBReview filing={{review}} />
  </main>);
}

void start().catch(error=>showMessage(error.message));
