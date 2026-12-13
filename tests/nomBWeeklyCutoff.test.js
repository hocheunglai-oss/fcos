import test from 'node:test';
import assert from 'node:assert/strict';
import { runNomBWeeklyReport } from '../api/_missingNomBWeekly.js';
import { runWithDeploymentRequestSafety } from '../api/_deploymentReadOnly.js';

const week = '2026-12-14';
const live = { VERCEL_ENV:'production', FCOS_ENABLE_MISSING_NOM_B_WEEKLY:'true' };
const sent = { week, status:'Sent' };
const never = () => assert.fail('cutoff check must not enter the delivery path');
function check({ date = week, time = '05:20:00', rows = [sent], env = live, failRead = false, reads = [] } = {}) {
  const client = { rpc:never, from(table) {
    assert.equal(table, 'missing_nom_b_weekly_deliveries');
    let matches = rows;
    return {
      select(field) { assert.equal(field,'status'); return this; },
      eq(field,v) { matches = matches.filter(r => r[field] === v); return this; },
      lt(field,v) { matches = matches.filter(r => r[field] < v); return this; },
      neq(field,v) { matches = matches.filter(r => r[field] !== v); return this; },
      in(field,vs) { matches = matches.filter(r => vs.includes(r[field])); return this; },
      limit(n) { assert.equal(n,1); return this; },
      async maybeSingle() {
        reads.push(table);
        if (failRead) return { error:new Error('read failed') };
        return { data:matches.length ? {status:matches[0].status} : null };
      },
    };
  } };
  return runWithDeploymentRequestSafety({headers:{host:'fcos.fcuno.com'}}, () => runNomBWeeklyReport(client,{
    now:() => new Date(date+'T'+time+'Z'), env, sender:never, sendMail:never, collect:never,
    gateway:{ verify:never }, rosterFor:never, loadProfiles:never,
  }),env);
}

test('Monday cutoff verifies all outcomes without an address read, mutation or send', async () => {
  const reads = [];
  assert.deepEqual(await check({reads}), {status:'delivery_verified',week});
  assert.equal(reads.length,3);
  assert.equal((await check({time:'05:29:59'})).status,'delivery_verified');
  await assert.rejects(check({rows:[]}),{code:'NOM_B_WEEKLY_PUBLICATION_MISSING'});
  await assert.rejects(check({failRead:true}),/read failed/);
  for (const status of ['Pending','Sending','Failed','Uncertain','Skipped']) {
    await assert.rejects(check({rows:[sent,{week,status}]}),{code:'NOM_B_WEEKLY_DELIVERY_INCOMPLETE'});
  }
});

test('a successful new Monday cannot hide old interrupted deliveries', async () => {
  for (const status of ['Pending','Sending','Failed','Uncertain']) {
    await assert.rejects(check({rows:[sent,{week:'2026-12-07',status}]}),{code:'NOM_B_WEEKLY_PRIOR_UNRESOLVED'});
  }
  assert.equal((await check({rows:[sent,{week:'2026-12-07',status:'Skipped'}]})).status,'delivery_verified');
});

test('cutoff preserves both gates, Monday and Hong Kong time limits', async () => {
  const reads = [];
  for (const off of [{VERCEL_ENV:'preview'},{FCOS_ENABLE_MISSING_NOM_B_WEEKLY:'false'},{FCOS_DISABLE_EMAIL_DELIVERY:'true'}]) {
    assert.equal((await check({env:{...live,...off},reads})).status,'disabled');
  }
  for (const opts of [{time:'05:19:59'},{time:'05:30:00'},{date:'2026-12-15'}]) {
    assert.equal((await check({...opts,reads})).status,'outside_window');
  }
  assert.equal(reads.length,0);
});

test('the extra scheduled hour never reaches the sender or changes a delivery', async () => {
  const reads = [];
  for (let minute = 0; minute < 60; minute += 5) {
    const result = await check({time:'05:'+String(minute).padStart(2,'0')+':00',reads});
    assert.equal(result.status, [20,25].includes(minute) ? 'delivery_verified' : 'outside_window');
  }
  assert.equal(reads.length,6);
});
