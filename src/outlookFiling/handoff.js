const LIMIT = 512 * 1024;
const CHUNK = 24 * 1024;
const encodedLimit = Math.ceil(LIMIT / 3) * 4;
const digest = /^[a-f0-9]{64}$/;

export const reviewPath = '/outlook/nom-b-review.html';
export const startupReviewPath = '/outlook/nom-b-startup-review.html';
export const validAttempt = value => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);

export function dialogAttempt(url, origin, path = reviewPath) {
  const parsed = new URL(url);
  const entries = [...parsed.searchParams.entries()];
  // Office may append _host_info to the dialog URL. Its value is not used.
  const applicationEntries = entries.filter(([name]) => name.toLowerCase() !== '_host_info');
  const [entry] = applicationEntries;
  if (parsed.origin !== origin || parsed.pathname !== path || parsed.hash ||
      entries.length - applicationEntries.length > 1 || applicationEntries.length !== 1 ||
      entry[0] !== 'attempt' || !validAttempt(entry[1])) {
    throw new Error('Open the FCOS review from the Outlook add-in.');
  }
  return entry[1];
}

function envelope(event, origin, attempt) {
  if (event?.origin !== origin || typeof event.message !== 'string' || event.message.length > CHUNK + 1024) return null;
  try {
    const payload = JSON.parse(event.message);
    return payload?.attempt === attempt ? payload : null;
  } catch {
    return null;
  }
}

async function hashBytes(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
}

function validateMetadata({ name, mime, size, sha256, sourceId, kind } = {}) {
  if (typeof name !== 'string' || !/^.{1,176}\.pdf$/iu.test(name) || /[\\/\x00-\x1f\x7f]/u.test(name) ||
      mime !== 'application/pdf' || !Number.isSafeInteger(size) || size < 6 || size > LIMIT ||
      !digest.test(sha256) || !digest.test(sourceId) || !['body','attachment'].includes(kind)) {
    throw new Error('The reviewed file must be a PDF of up to 512 KiB.');
  }
  return { id:'nom-b-' + sha256, sourceId, name, mime, size, sha256, kind };
}

export function encodeHandoff(file) {
  const meta = validateMetadata({
    name:file.name, mime:file.mime, size:file.bytes.length, sha256:file.sha256,
    sourceId:file.sourceId, kind:file.source.kind,
  });
  let binary = '';
  for (let offset=0; offset<file.bytes.length; offset+=8192) {
    binary += String.fromCharCode(...file.bytes.subarray(offset,offset+8192));
  }
  const base64 = btoa(binary);
  const parts = [];
  for (let offset=0; offset<base64.length; offset+=CHUNK) parts.push(base64.slice(offset,offset+CHUNK));
  return { meta, parts };
}

export function createHandoffReceiver(origin, attempt) {
  let state = null;
  let consumed = false;
  return async event => {
    if (consumed) return null;
    const message = envelope(event, origin, attempt);
    if (!message) return null;
    if (message.type === 'start') {
      if (state) throw new Error('The Outlook review was restarted. Open it again.');
      const meta = validateMetadata(message.meta);
      const expected = Math.ceil(meta.size / 3) * 4;
      if (message.mailboxToken != null && (typeof message.mailboxToken !== 'string' || message.mailboxToken.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(message.mailboxToken))) throw new Error('The Outlook mailbox proof is invalid.');
      state = { meta, expected, size:0, parts:[], mailboxToken:message.mailboxToken || null };
      return null;
    }
    if (message.type !== 'file-part') return null;
    if (!state || message.index !== state.parts.length ||
        typeof message.part !== 'string' || message.part.length < 1 ||
        message.part.length !== Math.min(CHUNK,state.expected-state.size) ||
        message.part.length > encodedLimit || !/^[a-zA-Z0-9+/]+={0,2}$/.test(message.part)) {
      throw new Error('The complete reviewed PDF could not be received.');
    }
    state.parts.push(message.part);
    state.size += message.part.length;
    if (state.size !== state.expected) return null;
    const { meta, parts, mailboxToken } = state;
    consumed = true;
    state = null;
    const base64 = parts.join('');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, character=>character.charCodeAt(0));
    if (bytes.length !== meta.size || btoa(binary) !== base64 || !binary.startsWith('%PDF-') || await hashBytes(bytes) !== meta.sha256) {
      throw new Error('The received file differs from the Outlook preview.');
    }
    return { file:{ ...meta, base64 }, mailboxToken };
  };
}

export function openFcosReview(file, office = window.Office, origin = window.location.origin, mailboxToken = null, path = reviewPath) {
  if (![reviewPath, startupReviewPath].includes(path)) return Promise.reject(new Error('Invalid Outlook review route.'));
  const url = new URL(path, origin);
  if (url.protocol !== 'https:' || !office?.context.requirements.isSetSupported('DialogApi','1.2') ||
      !office.context.requirements.isSetSupported('DialogOrigin','1.1')) {
    return Promise.reject(new Error('This Outlook client does not support the secure FCOS review window.'));
  }
  const transfer = encodeHandoff(file);
  const attempt = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte=>byte.toString(16).padStart(2,'0')).join('');
  url.searchParams.set('attempt',attempt);
  return new Promise((resolve,reject)=>{
    let dialog, sent=false, settled=false;
    function finish(error) {
      if (settled) return;
      settled=true;
      clearTimeout(timer);
      if (error) {
        dialog?.close();
        reject(error);
      } else resolve();
    }
    const timer=setTimeout(()=>finish(new Error('The FCOS review window did not receive the PDF.')),20000);
    office.context.ui.displayDialogAsync(url.href,{height:64,width:52,displayInIframe:false},result=>{
      if (settled) { result.value?.close(); return; }
      if (result.status !== office.AsyncResultStatus.Succeeded) {
        finish(new Error('Outlook could not open the FCOS review window.'));
        return;
      }
      dialog=result.value;
      dialog.addEventHandler(office.EventType.DialogEventReceived,()=>finish(new Error('The FCOS review window closed.')));
      dialog.addEventHandler(office.EventType.DialogMessageReceived,event=>{
        if (settled) return;
        const message=envelope(event,origin,attempt);
        if (message?.type==='received' && sent) finish();
        if (message?.type!=='ready' || sent) return;
        try {
          sent=true;
          const send=body=>dialog.messageChild(JSON.stringify({...body,attempt}),{targetOrigin:origin});
          send({type:'start',meta:transfer.meta,mailboxToken});
          transfer.parts.forEach((part,index)=>send({type:'file-part',part,index}));
        } catch {
          finish(new Error('Outlook could not transfer the reviewed PDF to FCOS.'));
        }
      });
    });
  });
}
