import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createHandoffReceiver,dialogAttempt } from './handoff.js';
import { createFilingConnection,destinationIdentity,filingIdentity,isVerifiedReceipt,readFilingAvailability,readPreviewIdentityAvailability,verifyPreviewMailbox } from './api.js';
import { supabase } from '../lib/supabaseClient.js';
import './outlook.css';

function Review() {
  const [file,setFile]=useState(null);
  const [enabled,setEnabled]=useState(null);
  const [previewIdentity,setPreviewIdentity]=useState(false);
  const [destinations,setDestinations]=useState([]);
  const [selected,setSelected]=useState('');
  const [destinationLink,setDestinationLink]=useState('');
  const [proposal,setProposal]=useState(null);
  const [receipt,setReceipt]=useState(null);
  const [status,setStatus]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [locked,setLocked]=useState(false);
  const mailboxToken=useRef(null);
  const [request]=useState(()=>createFilingConnection({auth:supabase?.auth,mailboxToken:()=>mailboxToken.current}));
  const operation=useRef(null);
  const inFlight=useRef(false);
  const selectedRecord=destinations.find(destination=>destination.key===selected);

  useEffect(()=>{
    let active=true;
    let readyTimer;
    async function initialize() {
      const origin=window.location.origin;
      const attempt=dialogAttempt(window.location.href,origin);
      const office=window.Office;
      if (!office || origin.slice(0,8)!=='https://') throw new Error('Open this review in Outlook over HTTPS.');
      await office.onReady();
      if (!active || !office.context.requirements.isSetSupported('DialogOrigin','1.1')) throw new Error('Outlook cannot verify the FCOS dialog origin.');
      const receive=createHandoffReceiver(origin,attempt);
      const send=type=>office.context.ui.messageParent(JSON.stringify({type,attempt}),{targetOrigin:origin});
      office.context.ui.addHandlerAsync(office.EventType.DialogParentMessageReceived,event=>{
        void receive(event).then(value=>{
          if (!value || !active) return;
          clearInterval(readyTimer);
          mailboxToken.current=value.mailboxToken;
          setFile(value.file);
          send('received');
        }).catch(error=>{
          clearInterval(readyTimer);
          if (active) setMessage(error.message);
        });
      },result=>{
        if (!active) return;
        if (result.status!==office.AsyncResultStatus.Succeeded) {
          setMessage('Outlook refused the secure review connection.');
          return;
        }
        send('ready');
        readyTimer=setInterval(()=>send('ready'),1000);
      });
    }
    void initialize().catch(error=>{if(active)setMessage(error.message);});
    void readFilingAvailability().then(async value=>{
      if (!active) return;
      setEnabled(value);
      if (value===false) {
        const verification=await readPreviewIdentityAvailability();
        if (active) setPreviewIdentity(Boolean(verification));
      }
    }).catch(error=>{if(active)setMessage(error.message);});
    return ()=>{active=false;clearInterval(readyTimer);};
  },[]);

  async function execute(run) {
    if (inFlight.current) return;
    inFlight.current=true;
    setBusy(true);
    setMessage('');
    try { await run(); } catch(error) { setMessage(error.message); }
    finally { inFlight.current=false;setBusy(false); }
  }

  function load() {
    void execute(async()=>{
      setProposal(null);
      setSelected('');
      setDestinations([]);
      const records=await request('destinations');
      setDestinations(records.filter(record=>record.slot==='NOM B' && /^[a-zA-Z0-9]{18}$/.test(record.recordId)));
      setStatus(records.some(record=>record.slot==='NOM B') ? '' : 'There are no authorized NOM B destinations for this account.');
    });
  }

  function reviewDestination() {
    void execute(async()=>{
      const destination=destinationIdentity(selectedRecord);
      setProposal(null);
      const result=await request('proposal',{destination,files:[filingIdentity(file)]});
      if (result.files?.length!==1 || result.files[0].sha256!==file.sha256 ||
          result.destination?.recordId!==destination.recordId || result.destination?.slot!==destination.slot ||
          result.destination?.environment!==destination.environment || !/^[a-f0-9]{64}$/.test(result.proposalHash || '')) {
        throw new Error('The Salesforce proposal does not match the reviewed PDF.');
      }
      setProposal({destination,result});
    });
  }

  function selectFromLink(value) {
    setDestinationLink(value);
    setProposal(null);
    try {
      const url = new URL(value.trim());
      const match = url.pathname.match(/^\/lightning\/r\/Nomination__c\/([A-Za-z0-9]{18})\/view\/?$/u);
      if (url.protocol !== 'https:' || !/(?:^|\.)(?:salesforce|force)\.com$/iu.test(url.hostname) || !match) {
        setSelected('');
        return;
      }
      // Only the server-returned authorized destination is used. The pasted URL is never opened.
      setSelected(destinations.find(record=>record.recordId===match[1])?.key || '');
    } catch { setSelected(''); }
  }

  function fileReviewed() {
    void execute(async()=>{
      setLocked(true);
      try {
        const {destination,result}=proposal;
        const verified=await request('confirm',{destination,files:[filingIdentity(file)],proposalHash:result.proposalHash});
        if (!verified.operationId || !verified.token || verified.proposalHash!==result.proposalHash) throw new Error();
        operation.current={destination,operationId:verified.operationId,token:verified.token};
        const saved=await request('upload',{...operation.current,file:{...filingIdentity(file),base64:file.base64}});
        if (saved?.existingVersion && saved.recordId===destination.recordId && saved.slot==='NOM B'
          && saved.existingVersion.sha256===file.sha256 && saved.existingVersion.size===file.size
          && /^068[a-zA-Z0-9]{15}$/.test(saved.existingVersion.contentVersionId || '')
          && /^069[a-zA-Z0-9]{15}$/.test(saved.existingVersion.contentDocumentId || '')
          && Number.isSafeInteger(saved.existingVersion.versionNumber) && saved.existingVersion.versionNumber>0) {
          operation.current=null;
          setProposal(null);
          setStatus('This PDF is already filed as NOM B version ' + saved.existingVersion.versionNumber + '.');
          return;
        }
        if (!isVerifiedReceipt(saved,file,destination)) throw new Error();
        setReceipt(saved);
      } catch(error) {
        if (error.uploadClosedWithoutWrite) {
          operation.current=null;
          setProposal(null);
          setLocked(false);
          throw error;
        }
        if (error.code==='PROPOSAL_CHANGED' && !operation.current) {
          setProposal(null);
          setLocked(false);
          throw error;
        }
        throw new Error(operation.current
          ? 'Filing outcome is unverified. Check the original attempt before trying again.'
          : 'The filing confirmation is unverified. Keep this review open and verify the destination before starting again.');
      }
    });
  }

  function reconcile() {
    void execute(async()=>{
      const {destination}=operation.current;
      const result=await request('reconcile',operation.current);
      const saved=result.receipt || result.receipts?.find(value=>isVerifiedReceipt(value,file,destination));
      if (!isVerifiedReceipt(saved,file,destination)) throw new Error('Filing is still unverified. No new upload was sent.');
      setReceipt(saved);
    });
  }

  return <main>
    <h1>Review NOM B filing</h1>
    {file && <p><strong>{file.name}</strong> · {file.kind==='body'?'Email body':'PDF attachment'}</p>}
    {!file && !message && <p role="status">Waiting for the reviewed PDF from Outlook.</p>}
    {enabled===false && <p role="status">NOM B filing is disabled in this environment.</p>}
    {enabled===false && previewIdentity && file &&
      <section aria-label="Outlook pilot identity">
        <a href="/login" target="_blank" rel="noopener noreferrer">Sign in to FCOS</a>
        <button type="button" disabled={busy} onClick={()=>void execute(async()=>{
          setStatus('');
          await verifyPreviewMailbox({auth:supabase?.auth,mailboxToken:mailboxToken.current});
          setStatus('Verified the dedicated Outlook pilot sign-in.');
        })}>Verify Outlook pilot sign-in</button>
      </section>}
    {enabled && file && !locked &&
      <section aria-label="Salesforce destination">
        <a href="/login" target="_blank" rel="noopener noreferrer">Sign in to FCOS</a>
        <button type="button" disabled={busy} onClick={load}>Load my NOM B destinations</button>
        {!!destinations.length && <>
          <label>Paste a Salesforce Buyer Nomination link
            <input type="url" disabled={busy} value={destinationLink} onChange={event=>selectFromLink(event.target.value)} />
          </label>
          <label>Salesforce nomination
            <select disabled={busy} value={selected} onChange={event=>{setDestinationLink('');setSelected(event.target.value);setProposal(null);}}>
              <option value="">Choose a nomination</option>
              {destinations.map(record=><option key={record.key} value={record.key}>{record.stemName} · {record.name} · {record.environment}</option>)}
            </select>
          </label>
          <button type="button" disabled={busy||!selectedRecord} onClick={reviewDestination}>Review destination</button>
        </>}
      </section>}
    {proposal && <section aria-label="File and destination">
      <h2>{selectedRecord?.stemName} · {selectedRecord?.name}</h2>
      <p>NOM B · {proposal.destination.environment} · {proposal.destination.recordId}</p>
      {proposal.result.snapshot?.versionNumber>0 && <p>Current Salesforce version {proposal.result.snapshot.versionNumber}</p>}
      <p>{proposal.result.files[0].action==='already-filed'?'Verify the previously filed copy.':'Create NOM B version ' + proposal.result.files[0].projectedVersion + '.'}</p>
      <p>{proposal.result.snapshot?.versionNumber>0?'The nomination stays received.':proposal.result.workflow==='set-received-green'?'The nomination will be marked received.':'The received status stays as it is.'}</p>
      {!locked && <button type="button" disabled={busy} onClick={fileReviewed}>File reviewed PDF</button>}
    </section>}
    {locked && operation.current && !receipt && <button type="button" disabled={busy} onClick={reconcile}>Check original filing</button>}
    {receipt && <p role="status">Verified NOM B version {receipt.versionNumber} in Salesforce.</p>}
    {status && <p role="status">{status}</p>}
    {message && <p role="alert">{message}</p>}
  </main>;
}
createRoot(document.getElementById('root')).render(<Review />);
