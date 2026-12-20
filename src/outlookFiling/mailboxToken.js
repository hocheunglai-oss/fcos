import { BrowserCacheLocation, InteractionRequiredAuthError, createNestablePublicClientApplication } from '@azure/msal-browser';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const mailbox='fcos-outlook-pilot@cosulich.com.hk';
const denied=()=>new Error('The dedicated Outlook pilot sign-in could not be verified.');

async function timed(operation, ms) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(operation),new Promise((_,reject)=>{timer=setTimeout(()=>reject(denied()),ms);})]);
  } finally { clearTimeout(timer); }
}

export async function acquirePilotMailboxToken(config, createClient=createNestablePublicClientApplication) {
  const {tenantId,clientId,scope}=config || {};
  if (!uuid.test(tenantId || '') || !uuid.test(clientId || '') || clientId==='00000003-0000-0000-c000-000000000000' ||
      typeof scope!=='string' || !/^[a-z][a-z0-9_.-]{0,99}$/i.test(scope)) throw denied();
  const client=await timed(()=>createClient({auth:{clientId,authority:'https://login.microsoftonline.com/'+tenantId},
    cache:{cacheLocation:BrowserCacheLocation.MemoryStorage}}),10000);
  const request={scopes:['api://'+clientId+'/'+scope],loginHint:mailbox};
  let result;
  try { result=await timed(()=>client.acquireTokenSilent(request),12000); }
  catch(error) {
    if (!(error instanceof InteractionRequiredAuthError)) throw denied();
    result=await timed(()=>client.acquireTokenPopup(request),120000);
  }
  if (result?.tenantId!==tenantId || result.account?.username?.toLowerCase()!==mailbox ||
      !(result.expiresOn instanceof Date) || result.expiresOn.getTime()<=Date.now()+15000 ||
      typeof result.accessToken!=='string' || result.accessToken.length>8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(result.accessToken)) throw denied();
  return result.accessToken;
}
