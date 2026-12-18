const endpoint='/api/outlook/nomination-filing';
const supported=new Set(['destinations','proposal','confirm','upload','reconcile']);
const messages={
  NOMINATION_FILING_NOT_ACTIVATED:'NOM B filing is disabled in this environment.',
  FCOS_DEPLOYMENT_READ_ONLY:'NOM B filing is disabled in this environment.',
  FCOS_SIGN_IN_REQUIRED:'Sign in to FCOS before reviewing a destination.',
  FCOS_SESSION_INVALID:'Your FCOS session expired. Sign in again.',
  FCOS_MODULE_FORBIDDEN:'This FCOS account does not have Outlook filing access.',
  NOMINATION_FILING_PILOT_ROLE_REQUIRED:'This FCOS account cannot file from Outlook.',
  PROPOSAL_CHANGED:'The Salesforce destination changed. Review it again before filing.',
};

function failure(code) {
  const err=new Error(messages[code] || 'FCOS could not verify this filing request.');
  err.code=code;
  return err;
}

export async function readFilingAvailability(fetcher=fetch) {
  const res=await fetcher(endpoint,{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
  const value=await res.json();
  if (res.ok && value.enabled === true && value.mailboxAuth) return value;
  // The existing server rejects unauthenticated requests when the route is enabled.
  if (res.status===401 && value.code==='FCOS_SIGN_IN_REQUIRED') return true;
  if ((res.status===503 && value.code==='NOMINATION_FILING_NOT_ACTIVATED') ||
      (res.status===403 && ['FCOS_DEPLOYMENT_READ_ONLY','FCOS_CI_READ_ONLY'].includes(value.code))) return false;
  throw failure(value.code);
}

export function createFilingConnection({auth,fetcher=fetch,mailboxToken=()=>null}={}) {
  let account;
  return async (action,payload={})=>{
    if (!supported.has(action)) throw new Error('Unsupported FCOS filing action.');
    const session=await auth?.getSession();
    const credentials=session?.data?.session;
    if (session?.error || !credentials?.access_token || !credentials?.user?.id) throw failure('FCOS_SIGN_IN_REQUIRED');
    if (account && account!==credentials.user.id) throw new Error('The FCOS account changed. Open a fresh review from Outlook.');
    account=credentials.user.id;
    const headers={'content-type':'application/json',authorization:'Bearer '+credentials.access_token};
    const token=mailboxToken();
    if (token) headers['x-fcos-outlook-mailbox-token']=token;
    if (credentials.provider_token) headers['x-fcos-fcuno-provider-token']=credentials.provider_token;
    const res=await fetcher(endpoint,{
      method:'POST',headers,body:JSON.stringify({...payload,action}),credentials:'omit',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(action==='upload'?45000:15000),
    });
    const value=await res.json();
    if (!res.ok) throw failure(value.code);
    return value;
  };
}

export function filingIdentity(file) {
  const {id,sourceId,name,mime,size,sha256}=file;
  return {id,sourceId,name,mime,size,sha256};
}

export function destinationIdentity(record) {
  return {environment:record.environment,recordId:record.recordId,slot:'NOM B'};
}

export function isVerifiedReceipt(receipt,file,destination) {
  return receipt?.mock===false && receipt.sha256===file.sha256 && receipt.fileName===file.name &&
    receipt.recordId===destination.recordId && receipt.slot==='NOM B' &&
    /^068[a-zA-Z0-9]{15}$/.test(receipt.contentVersionId || '');
}
