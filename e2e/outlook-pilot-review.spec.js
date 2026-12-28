// Synthetic Office dialog. All network requests are intercepted, including failures.
import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { encodeHandoff } from '../src/outlookFiling/handoff.js';

const origin = 'https://pilot.example.test';
const attempt = '1'.repeat(48);
const record = { key:'record', environment:'devee', recordId:'a0N000000000001AAA', slot:'NOM B', name:'Synthetic Buyer' };
let script;
test.beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['src/outlookFiling/review.jsx'], bundle:true, write:false, platform:'browser', loader:{'.css':'empty'},
    plugins:[{ name:'synthetic-session', setup(builder) {
      builder.onResolve({ filter:/supabaseClient\.js$/ }, () => ({ path:'session', namespace:'test' }));
      builder.onLoad({ filter:/.*/, namespace:'test' }, () => ({ contents:
        "export const supabase={auth:{getSession:async()=>({data:{session:{access_token:'synthetic',user:{id:'pilot'}}}})}};" }));
    } }],
  });
  script = bundle.outputFiles[0].text;
});

for (const scenario of ['body','attachment','rollback','unknown','off']) {
  test('NOM B review / ' + scenario, async ({page}) => {
    const kind = scenario === 'attachment' ? 'attachment' : 'body';
    const bytes = Buffer.from('%PDF-1.4 synthetic ' + kind);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const name = kind + '.pdf';
    const handoff = encodeHandoff({name,bytes,sha256,sourceId:'2'.repeat(64),source:{kind},mime:'application/pdf'});
    let uploads = 0;
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/outlook/nom-b-review.html') return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
      if (url.pathname !== '/api/outlook/nomination-filing') return route.abort();
      if (req.method() === 'GET') return route.fulfill({json:{enabled:true,mailboxAuth:{scope:'NomB.Pilot'}}});
      expect(req.headers()['x-fcos-outlook-mailbox-token']).toBe('a.b.c');
      const {action,destination,files,file} = req.postDataJSON();
      const proposalHash = '3'.repeat(64);
      if (action === 'destinations') return route.fulfill({json:scenario === 'off' ? [] : [record]});
      if (action === 'proposal') return route.fulfill({json:{destination,files,proposalHash}});
      if (action === 'confirm') return route.fulfill({json:{operationId:'operation',token:'fixture',proposalHash}});
      if (action !== 'upload') return route.abort();
      uploads++;
      expect(file.base64).toBe(bytes.toString('base64'));
      if (scenario === 'rollback' || scenario === 'unknown') return route.fulfill({
        status:scenario === 'rollback' ? 409 : 502, json:{code:'FILING_NO_WRITE_NEW_CONFIRMATION_REQUIRED'} });
      return route.fulfill({json:{mock:false,recordId:record.recordId,slot:'NOM B',contentVersionId:'068000000000001AAA',
        versionNumber:1,sha256,fileName:name}});
    });
    await page.goto(origin + '/outlook/nom-b-review.html?attempt=' + attempt);
    await page.evaluate(({handoff,attempt}) => {
      window.Office = {onReady:async()=>{},EventType:{},AsyncResultStatus:{Succeeded:'ok'},context:{
        requirements:{isSetSupported:()=>true},ui:{messageParent:()=>{},addHandlerAsync:(_,handler,done)=>{
          done({status:'ok'});
          const send = message => handler({origin:location.origin,message:JSON.stringify({...message,attempt})});
          send({type:'start',meta:handoff.meta,mailboxToken:'a.b.c'});
          handoff.parts.forEach((part,index)=>send({type:'file-part',index,part}));
        }}}};
    },{handoff,attempt});
    await page.addScriptTag({content:script});
    const button = name => page.getByRole('button',{name});
    await button('Load my NOM B destinations').click();
    if (scenario === 'off') {
      await expect(page.getByRole('status')).toContainText(/no authorized|disabled|off/i);
      await expect(button('File reviewed PDF')).toHaveCount(0);
      expect(uploads).toBe(0);
      return;
    }
    await page.getByRole('combobox').selectOption(record.key);
    await button('Review destination').click();
    await button('File reviewed PDF').click();
    if (scenario === 'rollback') {
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(button('Review destination')).toBeEnabled();
      await expect(button('Check original filing')).toHaveCount(0);
    } else if (scenario === 'unknown') {
      await expect(button('Check original filing')).toBeEnabled();
      await expect(button('Review destination')).toHaveCount(0);
    } else await expect(page.getByRole('status')).toContainText('Verified NOM B version 1');
    await expect(button('File reviewed PDF')).toHaveCount(0);
    expect(uploads).toBe(1);
  });
}
