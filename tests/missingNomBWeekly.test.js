import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNomBWeeklySnapshot, weeklyNomBReportAssignment, nomBWeeklyDeadline, renderNomBWeeklyMail, runNomBWeeklyReport, getNomBWeeklySnapshot, createNomBWeeklyHandlers } from '../api/_missingNomBWeekly.js';
import { relayLiveNomBWeeklyCron, relayLiveReportCron, deploymentHeader } from '../api/_marketCronIngress.js';
import { deploymentRequestSafety, runWithDeploymentRequestSafety } from '../api/_deploymentReadOnly.js';
import { weeklyReminderSummary } from '../shared/nomBWeeklyCoverage.js';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const roster = [
  { user_id:A, email:'a@example.invalid', name:'Trader A <desk>' },
  { user_id:B, email:'b@example.invalid', name:'Trader B' },
];
const week = '2026-11-09';
const asOf = '2026-11-09T03:00:15.000Z';
const approval = r => createHash('sha256').update(JSON.stringify([r.user_id,r.email])).digest('hex');
const env = { FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES:roster.map(approval).join(','), VERCEL_ENV:'production', FCOS_ENABLE_MISSING_NOM_B_WEEKLY:'true', VERCEL_DEPLOYMENT_ID:'dpl_fixture', CRON_SECRET:'fixture-secret' };
const fact = (id, createdAt, extra = {}) => ({
  stem:{ Id:id, CreatedDate:createdAt, RefCode__c:id, Delivery_Date__c:'2026-11-05' },
  assignment:{ status:'resolved', profile:{ id:B, full_name:'Trader B' } },
  nomination:{ Id:'confirmation' }, documents:[], deadlineOwner:{ id:A, full_name:'Trader A <desk>' },
  ...extra,
});
const snapshot = () => buildNomBWeeklySnapshot({ week,asOf,roster,prior:[],scanThrough:'2026-11-08T16:00:00.000Z', facts:[
  fact('delivered','2026-11-02T02:00:00.000Z'),
  fact('expected','2026-11-03T02:00:00.000Z',{stem:{Id:'expected',CreatedDate:'2026-11-03T02:00:00.000Z',Expected_Delivery_Date__c:'2026-11-04'}}),
  fact('filed','2026-11-02T03:00:00.000Z',{documents:[{}],filedAt:'2026-11-04T03:00:00.000Z'}),
  fact('unknown','2026-11-02T03:00:00.000Z',{documents:[{}],deadlineOwner:null}),
  fact('too-old','2026-10-31T15:59:59.999Z'),
], reminders:[
  {status:'Sent',stem_id:'delivered',recipient_user_id:A,sent_at:'2026-11-04T03:00:00.000Z'},
  {status:'Sent',stem_id:'too-old',recipient_user_id:B,sent_at:'2026-11-04T03:00:00.000Z'},
  {status:'Uncertain',stem_id:'expected',recipient_user_id:B,sent_at:'2026-11-04T03:00:00.000Z'},
]});

test('weekly cron checks authentication and matching live deployment before opening the delivery client', async () => {
  const denied = Object.assign(new Error('Unauthorized cron request.'), { status: 401 });
  let clientCalls = 0;
  const { missingNomBWeeklyCron } = createNomBWeeklyHandlers({
    requireCronAuthorization(req) {
      if (!req.authenticated) throw denied;
    },
    supabaseAdminClient() {
      clientCalls++;
      throw new Error('Delivery client must remain unopened');
    },
  });

  await assert.rejects(missingNomBWeeklyCron({}, { headers: {} }), { status: 401 });
  await assert.rejects(missingNomBWeeklyCron({}, {
    authenticated: true, headers: { [deploymentHeader]: 'dpl_stale_fixture' },
  }), { status: 409, code: 'NOM_B_WEEKLY_DEPLOYMENT_CHANGED' });
  assert.equal(clientCalls, 0);
  assert.equal(relayLiveReportCron('unrelatedHandler', null), null);
});

test('HK deadline excludes weekends and the gazetted Christmas and New Year holidays', () => {
  assert.equal(nomBWeeklyDeadline('2026-12-24T03:00:00.000Z'),'2026-12-30T15:59:59.999Z');
  assert.equal(nomBWeeklyDeadline('2026-12-31T03:00:00.000Z'),'2027-01-06T15:59:59.999Z');
});

test('weekly reporting attributes confirmed trader names without extending filing authorization', () => {
  const traders = [
    ['Kelvin Zeng','KZ','kelvin','Kelvin Zeng'],
    ['Mayshen Yu','MY','mayshen','Mayshen Yu'],
    ['Vu Huu Long','LV','long','Long Vu'],
    ['Nguyen Hai Nam','NN','nam','Hainam Nguyen'],
  ];
  for (const [label, id, login, name] of traders) {
    const profile = { id, full_name:id, active:true, email:login+'@cosulich.com.hk' };
    const nomination = { Buyer_Supplier_Trader__c:label, Deprecated__c:false, RecordType:{DeveloperName:'Buyer'} };
    const assignment = { status:'UNRESOLVED_TRADER' };
    assert.deepEqual(weeklyNomBReportAssignment({ nomination,assignment },[profile]), {status:'resolved',profile:{...profile,full_name:name}});
    assert.equal(weeklyNomBReportAssignment({ nomination,assignment },[{...profile,active:false}]).profile,undefined);
    assert.equal(weeklyNomBReportAssignment({ nomination,assignment },[profile,{...profile,id:'duplicate'}]).profile,undefined);
    assert.equal(weeklyNomBReportAssignment({ nomination:{...nomination,Deprecated__c:true},assignment },[profile]),assignment);
    assert.deepEqual(weeklyNomBReportAssignment({ nomination,assignment:{status:'resolved',profile} },[profile]).profile, {...profile,full_name:name});
  }
});

test('a named confirmation counts under the Salesforce trader without scoring an unverified FCOS identity', () => {
  const nomination = { Buyer_Supplier_Trader__c:'Ken Ito', BT_ST_Email_Address__c:'bunker@cosulich.com.hk',
    Deprecated__c:false, RecordType:{DeveloperName:'Buyer'} };
  const original = {status:'UNRESOLVED_TRADER'};
  const named = weeklyNomBReportAssignment({nomination,assignment:original},[]);
  const absent = weeklyNomBReportAssignment({nomination:null,assignment:original},[]);
  const report = buildNomBWeeklySnapshot({
    week, asOf, roster:[], prior:[], reminders:[], facts:[
      fact('named','2026-11-02T02:00:00.000Z',{nomination,assignment:named,deadlineOwner:null}),
      fact('absent','2026-11-02T03:00:00.000Z',{nomination:null,assignment:absent,deadlineOwner:null}),
    ],
  });
  assert.equal(named.profile,undefined);
  assert.deepEqual(report.cases.map(c=>[c.trader.name,c.reason]).sort(),[
    ['Ken Ito','FCOS login unverified'],
    ['Unassigned','UNRESOLVED_TRADER'],
  ]);
  assert.deepEqual(report.traders.map(t=>[t.name,t.missing,t.due]),[['Ken Ito',1,0],['Unassigned',1,0]]);
  assert.equal(report.unverified,2);
});

test('Ken Ito weekly attribution requires one active profile at his directory-confirmed login', () => {
  const nomination = { Buyer_Supplier_Trader__c:'Ken Ito', BT_ST_Email_Address__c:'bunker@cosulich.com.hk',
    Deprecated__c:false, RecordType:{DeveloperName:'Buyer'} };
  const fact = { nomination, assignment:{status:'UNRESOLVED_TRADER'} };
  const ken = { id:'ken', email:'ken@cosulich.com.hk', full_name:'ITO KEN', active:true };
  const shared = { id:'bunker', email:nomination.BT_ST_Email_Address__c, full_name:'Ken Ito', active:true };
  const assignment = weeklyNomBReportAssignment(fact, [shared,ken]);
  assert.deepEqual(assignment, { status:'resolved', profile:{ ...ken, full_name:'Ken Ito' } });
  for (const directory of [[shared], [shared,{...ken,active:false}], [ken,{...ken,id:'duplicate'}]]) {
    const unresolved = weeklyNomBReportAssignment(fact,directory);
    assert.equal(unresolved.profile,undefined);
    assert.equal(unresolved.reportedTrader.full_name,'Ken Ito');
  }
  const report = buildNomBWeeklySnapshot({
    week, asOf, roster:[], prior:[], reminders:[],
    facts:[{ stem:{ Id:'ken-missing', CreatedDate:'2026-11-02T02:00:00.000Z' }, nomination, assignment, documents:[] }],
  });
  assert.equal(report.cases[0].reason,'Nom B not filed');
  assert.deepEqual(report.cases[0].trader,{ traderId:ken.id, name:'Ken Ito' });
});

test('28 December attributes open cases to an approved pending Trader without a profile', () => {
  const nomination = {
    Buyer_Supplier_Trader__c: 'Ken Ito', BT_ST_Email_Address__c: 'bunker@cosulich.com.hk',
    Deprecated__c: false, RecordType: { DeveloperName: 'Buyer' },
  };
  const pending = { id: 'ec850cea-c2ab-4d32-8d48-a68f42695723', email: 'ken@cosulich.com.hk', full_name: 'KI' };
  const original = { status: 'UNRESOLVED_TRADER' };
  const source = { nomination, assignment: original };
  const assignment = weeklyNomBReportAssignment(source, [], [pending]);
  const report = buildNomBWeeklySnapshot({
    week: '2026-12-28', asOf: '2026-12-28T03:00:00.000Z',
    roster: [], prior: [], reminders: [],
    facts: [fact('ken-open','2026-12-22T00:00:00.000Z',{ nomination,assignment,deadlineOwner:null })],
  });
  assert.equal(assignment.profile, undefined);
  assert.deepEqual(report.cases[0].trader, { traderId: 'pending-fcuno:' + pending.id, name: 'Ken Ito' });
  assert.equal(report.cases[0].reason, 'Nom B not filed (Trader activation pending)');
  assert.equal(report.traders[0].due, 0);
  assert.equal(report.traders[0].remindersTotal, 0);
  for (const grants of [[], [pending,pending], [{ ...pending, email: nomination.BT_ST_Email_Address__c }]]) {
    assert.equal(weeklyNomBReportAssignment(source, [], grants).pendingTrader, undefined);
  }
  const profile = { id: 'live-ken', email: pending.email, active: true };
  assert.equal(weeklyNomBReportAssignment(source, [profile], [pending]).profile.id, profile.id);
  assert.equal(weeklyNomBReportAssignment(source, [profile,{...profile,id:'collision'}], [pending]).pendingTrader, undefined);
});

test('November cohort, red subset, reassignment and accepted sends reconcile to the email', () => {
  const report = snapshot(), [a,b] = report.traders;
  assert.deepEqual([report.totals.missing,report.totals.overdue,report.totals.overdueDelivered,report.totals.filed],[2,2,1,1]);
  assert.deepEqual([a.due,a.onTime,a.remindersWeek,a.remindersTotal,b.missing,b.remindersWeek],[3,1,1,1,2,0]);
  assert.equal(report.unverified,1);
  assert.equal(report.cases[0].stemId,'delivered');
  assert.equal(report.cases[0].trader.traderId,B);
  assert.deepEqual(report.trend.map(p=>[p.week,p.missing,p.remindersWeek]),[['2026-11-02',null,0],[week,2,1]]);
  const mail = renderNomBWeeklyMail(report,roster[0].email);
  assert.equal(mail.to,roster[0].email);
  assert.match(mail.html,/Trader A &lt;desk&gt;/);
  assert.match(mail.html,/1 Overdue \(Delivered\)/);
  assert.match(mail.html,/Overall weekly trend/);
  assert.match(mail.html,/missing-nom-b\/weekly\?week=2026-11-09/);
  assert.doesNotMatch(mail.html,/<desk>|too-old/);
});

const runLiveFixture = (client,deps) => runWithDeploymentRequestSafety({headers:{host:"fcos.fcuno.com"}},()=>runNomBWeeklyReport(client,deps),deps.env);

function deliveryFixture({ transportFailure = false } = {}) {
  let row;
  const deliveries = new Map(), sent = [];
  const profiles = new Map(roster.map(r => [r.user_id,{id:r.user_id,email:r.email,active:true}]));
  const client = {
    from(table) {
      const predicates = [];
      const matches = record => record && predicates.every(testRow => testRow(record));
      const q = {
        select() { return q; },
        eq(key,value) { predicates.push(record => record[key] === value); return q; },
        neq(key,value) { predicates.push(record => record[key] !== value); return q; },
        in(key,values) { predicates.push(record => values.includes(record[key])); return q; },
        order() { return q; }, limit() { return q; },
        async maybeSingle() {
          if (table.endsWith('_snapshots')) return {data:matches(row) ? row : null};
          if (table === 'user_profiles') return {data:[...profiles.values()].find(matches) ?? null};
          if (table.endsWith('_deliveries')) return {data:[...deliveries.values()].find(matches) ?? null};
          throw Error(table);
        },
      };
      return q;
    },
    async rpc(name,p) {
      if (name === 'fcos_pending_trader_reporting_identities') return {data:[]};
      if (name.endsWith('_publish')) {
        if (row) return {data:false};
        row = { week:p.p_week, snapshot:p.p_snapshot };
        for (const rec of p.p_recipients) deliveries.set(rec.user_id, {week:p.p_week,user_id:rec.user_id,recipient_email:rec.email,status:'Pending'});
        return {data:true};
      }
      if (name.endsWith('_claim')) {
        const pending = [...deliveries.values()].filter(r=>r.status==='Pending');
        for (const rec of pending) Object.assign(rec,{status:'Sending',token:p.p_token});
        return {data:pending.map(r=>({...r}))};
      }
      if (name.endsWith('_finish')) {
        const rec=deliveries.get(p.p_user_id);
        if (rec.status !== 'Sending' || rec.token !== p.p_token) return {data:false};
        rec.status=p.p_status;
        return {data:true};
      }
      throw Error(name);
    },
  };
  const deps = {
    env, now:()=>new Date(asOf),
    gateway:{ verify:async()=>'fixture-org' }, sender:async()=>({mailboxId:'fixture',emailAddress:'sender@example.invalid'}),
    loadProfiles:async()=>[...profiles.values()], rosterFor:async()=>({roster,unresolved:0}), collect:async()=>snapshot(),
    sendMail:async mail=>{sent.push(mail); if(transportFailure && mail.to===roster[0].email) throw Error('unknown outcome');},
  };
  return {client,deps,sent,deliveries,profiles};
}

test('concurrent sends and a later retry cannot resend either sent or uncertain copies', async () => {
  const {client,deps,sent,deliveries} = deliveryFixture({transportFailure:true});
  await Promise.all([runLiveFixture(client,deps),runLiveFixture(client,deps)]);
  await runLiveFixture(client,deps);
  assert.deepEqual(sent.map(m=>m.to).sort(),roster.map(r=>r.email));
  assert.equal(deliveries.get(A).status,'Uncertain');
  assert.equal(deliveries.get(B).status,'Sent');
  assert.equal(sent[0].html,sent[1].html);
});

test('snapshot matches the email week and denies an inactive or unauthorized reader', async () => {
  const {client,deps,profiles} = deliveryFixture();
  await runLiveFixture(client,deps);
  assert.deepEqual(await getNomBWeeklySnapshot({week},{client,profile:{id:A}}),{snapshot:snapshot()});
  await assert.rejects(getNomBWeeklySnapshot({week},{client,profile:{id:'not-in-roster'}}),{status:403});
  profiles.get(A).active=false;
  await assert.rejects(getNomBWeeklySnapshot({week},{client,profile:{id:A}}),{status:403});
});

test('unpromoted staged deployment cannot forward the weekly Nom B cron', async () => {
  const req = { method:'GET',url:'/api/functions/missingNomBWeeklyCron',headers:{host:'fcos-fixture.vercel.app',authorization:'Bearer fixture-secret'} };
  const called = [];
  const actual = await relayLiveNomBWeeklyCron(req,{env,safety:deploymentRequestSafety(req,env),report:()=>{},fetchImpl:async (url,options)=>{
    called.push([url.pathname,options.headers]);
    return new Response('{}',{headers:{[deploymentHeader]:'dpl_previous'}});
  }});
  assert.equal(actual,null);
  assert.deepEqual(called,[['/api/release-identity',undefined]]);
  env.FCOS_ENABLE_MISSING_NOM_B_WEEKLY = 'false';
  assert.deepEqual(await runNomBWeeklyReport(null,{env}),{status:'disabled'});
  env.FCOS_ENABLE_MISSING_NOM_B_WEEKLY = 'true';
});

test('weekly collector requires an exact verified filing, stable owner and active recipient before scoring or routing', async () => {
  const { client, deps, sent, deliveries } = deliveryFixture();
  const created = '2026-11-02T03:00:00.000Z';
  const filed = '2026-11-03T03:00:00.000Z';
  const id = (prefix, i) => prefix + String(i).padStart(15, '0');
  const stems = Array.from({ length: 9 }, (_, i) => ({ Id:id('a0H', i), CreatedDate:created }));
  const confirmations = stems.map((stem, i) => ({
    Id:id('a0N', i), STEM__c:stem.Id, CreatedDate:created, Deprecated__c:false, IsDeleted:false,
    RecordType:{ DeveloperName:'Buyer' }, SystemModstamp:i === 3 ? asOf : created,
  }));
  const uploads = stems.slice(0, 4).map((stem, i) => ({
    operation_id:i, stem_id:stem.Id, nomination_id:confirmations[i].Id,
    result:{ verified:i !== 1, contentDocumentId:id('069', i), contentVersionId:id('068', i) },
  }));
  const sources = {
    missing_nom_b_upload_operations:uploads, missing_nom_b_weekly_snapshots:[], missing_nom_b_reminders:[],
  };
  const from = client.from.bind(client);
  client.from = table => {
    const q = from(table);
    const eq = q.eq;
    const filters = {};
    q.eq = (key, value) => {
      filters[key] = value;
      return eq(key, value);
    };
    q.gte = q.lt = () => q;
    q.range = async (start, end) => {
      if (table === 'missing_nom_b_upload_operations') {
        if (!filters.status) {
          assert.deepEqual(filters, { source_org_id:'fixture-org' });
          // An unresolved FCOS operation blocks an otherwise eligible native file.
          return { data:[{ stem_id:stems[8].Id }] };
        }
        assert.deepEqual(filters, { source_org_id:'fixture-org', status:'Completed' });
      }
      if (table === 'missing_nom_b_reminders') {
        assert.deepEqual(filters, { source_org_id:'fixture-org', status:'Sent' });
      }
      return { data:sources[table].slice(start, end + 1) };
    };
    if (table === 'missing_nom_b_scan_state') q.maybeSingle = async () => ({ data:{ completed_through:created } });
    if (table === 'dashboard_nom_b_policies') q.eq = async (key, value) => {
      assert.deepEqual([key, value], ['mode', 'waive']);
      return { data:[{ stem_id:stems[4].Id }] };
    };
    return q;
  };
  // Keep the production roster resolver and collector. All provider data and transport are synthetic.
  delete deps.collect;
  delete deps.rosterFor;
  deps.gateway.query = async query => {
    if (query.includes('GROUP BY Buyer_Supplier_Trader__c')) return roster.map(r => ({ Buyer_Supplier_Trader__c:r.name }));
    if (query.includes('FROM User ')) return roster.map(r => ({ Name:r.name, Email:r.email, IsActive:r.user_id === A }));
    if (query.includes('FROM STEM__c ')) return stems;
    if (query.includes('FROM Nomination__c ')) return confirmations;
    if (query.includes('FROM ContentVersion ')) {
      assert.match(query, /FirstPublishLocationId,VersionNumber,IsLatest,PublishStatus/);
      assert.equal(query.split(' IN ')[1], "('" + id('069',6) + "','" + id('069',7) + "')");
      return [6,7].map(i => ({
        Id:id('068',i), ContentDocumentId:id('069',i), FirstPublishLocationId:confirmations[i].Id,
        VersionNumber:'1', IsLatest:true, PublishStatus:'P',
        CreatedDate:i === 6 ? '2026-11-05T15:59:59.999Z' : '2026-11-05T16:00:00.000Z',
      }));
    }
    throw Error('Unexpected weekly query');
  };
  deps.gateway.facts = async ids => {
    assert.deepEqual(ids, stems.map(s => s.Id));
    return stems.map((stem, i) => fact(stem.Id, created, {
      nomination:confirmations[i], assignment:{ profile:{ id:A, full_name:roster[0].name } },
      documents:i < 4 ? [{ ContentDocumentId:id('069', i) }] : i < 6 ? [] : [{
        ContentDocumentId:id('069',i), LinkedEntityId:confirmations[i].Id,
        ContentDocument:{ Id:id('069',i), IsDeleted:false, LatestPublishedVersionId:id('068',i) },
      }],
    }));
  };
  deps.gateway.byIds = async (object, fields, ids) => {
    assert.equal(object, 'ContentVersion');
    assert.equal(fields, 'Id,ContentDocumentId,CreatedDate');
    return ids.map(Id => ({ Id, ContentDocumentId:Id === id('068', 2) ? id('069', 99) : '069' + Id.slice(3), CreatedDate:filed }));
  };
  const result = await runLiveFixture(client, deps);
  assert.equal(result.unresolvedRecipients, 1);
  assert.deepEqual([...deliveries.keys()], [A]);
  assert.deepEqual(sent.map(m => m.to), [roster[0].email]);
  assert.match(sent[0].html, /Reminder scans did not cover/);
  const { snapshot:report } = await getNomBWeeklySnapshot({ week }, { client, profile:{ id:A } });
  // Two FCOS filings and two Salesforce filings. Only one of each was verifiably on time.
  // One unverified upload, one wrong document one late ownership edit and one pending upload remain unscored.
  assert.equal(report.totals.filed, 4);
  assert.equal(report.unverified, 4);
  assert.equal(report.scoringCoverage.outsidePeriod, 0);
  assert.match(renderNomBWeeklyMail(report, roster[0].email).text, /Scored 4 of 8 cases due this week/);
  assert.equal(report.totals.due, 4);
  assert.equal(report.totals.onTime, 2);
  assert.deepEqual(report.cases.map(c => c.stemId), [stems[5].Id]);
  assert.equal((await runLiveFixture(client, deps)).status, 'complete');
  assert.equal(sent.length, 1);
});

test('28 December collector uses the pending directory for Ken without adding him to deliveries', async () => {
  const { client, deps, sent, deliveries } = deliveryFixture();
  const created = '2026-12-21T03:00:00.000Z';
  const stem = { Id:'a0H000000000000001', CreatedDate:created };
  const nomination = {
    Id:'a0N000000000000001', STEM__c:stem.Id, CreatedDate:created, SystemModstamp:created,
    Buyer_Supplier_Trader__c:'Ken Ito', BT_ST_Email_Address__c:'bunker@cosulich.com.hk',
    Deprecated__c:false, RecordType:{DeveloperName:'Buyer'},
  };
  const pending = { id:'ec850cea-c2ab-4d32-8d48-a68f42695723', email:'ken@cosulich.com.hk', full_name:'KI' };
  const from = client.from.bind(client);
  client.from = table => {
    const query = from(table);
    query.gte = query.lt = () => query;
    query.range = async () => ({ data:[] });
    if (table === 'missing_nom_b_scan_state') query.maybeSingle = async () => ({ data:null });
    if (table === 'dashboard_nom_b_policies') query.eq = async () => ({ data:[] });
    return query;
  };
  const rpc = client.rpc.bind(client);
  client.rpc = (name, args) => name === 'fcos_pending_trader_reporting_identities'
    ? Promise.resolve({ data:[pending] }) : rpc(name,args);
  delete deps.collect;
  delete deps.rosterFor;
  deps.now = () => new Date('2026-12-28T03:00:15.000Z');
  deps.gateway.query = async query => {
    if (query.includes('GROUP BY Buyer_Supplier_Trader__c')) return [
      {Buyer_Supplier_Trader__c:roster[0].name}, {Buyer_Supplier_Trader__c:'Ken Ito'},
    ];
    if (query.includes('FROM User ')) return [{Name:roster[0].name,Email:roster[0].email,IsActive:true}];
    if (query.includes('FROM STEM__c ')) return [stem];
    if (query.includes('FROM Nomination__c ')) return [nomination];
    throw Error('Unexpected weekly query');
  };
  deps.gateway.facts = async () => [fact(stem.Id,created,{nomination,assignment:{status:'UNRESOLVED_TRADER'}})];
  deps.gateway.byIds = async (object, fields, ids) => {
    assert.deepEqual([object,fields,ids], ['ContentVersion','Id,ContentDocumentId,CreatedDate',[]]);
    return [];
  };
  await runLiveFixture(client, deps);
  const { snapshot:report } = await getNomBWeeklySnapshot({ week:'2026-12-28' }, { client,profile:{id:A} });
  assert.equal(report.cases[0].trader.name, 'Ken Ito');
  assert.equal(report.cases[0].reason, 'Nom B not filed (Trader activation pending)');
  assert.deepEqual([...deliveries.keys()], [A]);
  assert.deepEqual(sent.map(mail => mail.to), [roster[0].email]);
});

test('weekly report denies a changed address, skipped recipient and active nonrecipient', async () => {
  const { client, deps, profiles, deliveries } = deliveryFixture();
  await runLiveFixture(client, deps);
  const read = id => getNomBWeeklySnapshot({ week }, { client, profile:{ id } });
  profiles.set('other', { id:'other', email:'other@example.invalid', active:true });
  await assert.rejects(read('other'), { status:403 });
  profiles.get(A).email = 'changed@example.invalid';
  await assert.rejects(read(A), { status:403 });
  profiles.get(A).email = roster[0].email.toUpperCase();
  assert.deepEqual(await read(A), { snapshot:snapshot() });
  deliveries.get(A).status = 'Skipped';
  await assert.rejects(read(A), { status:403 });
  assert.deepEqual(await read(B), { snapshot:snapshot() });
});

test('weekly scheduler never opens storage outside the Hong Kong window or with either gate off', async () => {
  const { deps } = deliveryFixture();
  const client = { from:() => assert.fail('unexpected database access') };
  for (const when of ['2026-11-09T02:59:59.999Z', '2026-11-09T05:00:00Z', '2026-11-10T03:00:00Z']) {
    assert.equal((await runLiveFixture(client, { ...deps, now:() => new Date(when) })).status, 'outside_window');
  }
  for (const override of [{ VERCEL_ENV:'preview' }, { FCOS_ENABLE_MISSING_NOM_B_WEEKLY:'false' }, { FCOS_DISABLE_EMAIL_DELIVERY:'true' }]) {
    assert.equal((await runLiveFixture(client, { ...deps, env:{ ...env, ...override } })).status, 'disabled');
  }
  for (const when of ['2026-11-09T03:00:00Z', '2026-11-09T04:59:59.999Z']) {
    const fixture = deliveryFixture();
    assert.equal((await runLiveFixture(fixture.client, { ...fixture.deps, now:() => new Date(when) })).sent, 2);
  }
});

test('weekly send rechecks the next recipient after a prior delivery and never retries a skipped claim', async () => {
  const { client, deps, profiles, sent, deliveries } = deliveryFixture();
  const capture = deps.sendMail;
  deps.sendMail = async mail => {
    await capture(mail);
    profiles.get(B).active = false;
  };
  const result = await runLiveFixture(client, deps);
  assert.equal(result.skipped, 1);
  assert.equal(deliveries.get(B).status, 'Skipped');
  profiles.get(B).active = true;
  await runLiveFixture(client, deps);
  assert.deepEqual(sent.map(mail => mail.to), [roster[0].email]);
});

test('an unverified weekly finish stops the batch and the next run cannot resend the open claim', async () => {
  const { client, deps, sent, deliveries } = deliveryFixture();
  const rpc = client.rpc;
  client.rpc = async (name, payload) => name.endsWith('_finish') ? { data:false } : rpc(name, payload);
  await assert.rejects(runLiveFixture(client, deps), { code:'NOM_B_WEEKLY_OUTCOME_UNVERIFIED' });
  assert.equal(deliveries.get(A).status, 'Sending');
  client.rpc = rpc;
  await runLiveFixture(client, deps);
  assert.deepEqual(sent.map(mail => mail.to), [roster[0].email]);
  assert.equal(deliveries.get(B).status, 'Sending');
});

test('weekly retries surface failed and uncertain outcomes without contacting providers again', async () => {
  for (const outcome of ['Failed', 'Uncertain']) {
    const { client, deps, sent, deliveries } = deliveryFixture();
    deps.sendMail = async mail => {
      sent.push(mail);
      if (mail.to === roster[0].email) throw Object.assign(Error('delivery error'), { mailDeliveryUncertain:outcome === 'Uncertain' });
    };
    const initial = await runLiveFixture(client, deps);
    assert.equal(initial.status, 'attention_required');
    assert.equal(initial[outcome.toLowerCase()], 1);
    assert.equal(deliveries.get(A).status, outcome);
    deps.sender = () => assert.fail('no sender lookup on a terminal retry');
    assert.deepEqual(await runLiveFixture(client, deps), { status:'attention_required', week, sent:0 });
    assert.equal(sent.length, 2);
  }
});

test('claim expiry surfaces an uncertain outcome on the same scan without resending', async () => {
  const { client, deps, sent, deliveries } = deliveryFixture();
  await runLiveFixture(client, deps);
  deliveries.get(A).status = 'Sending';
  const rpc = client.rpc;
  client.rpc = async (name, p) => {
    if (name.endsWith('_claim')) deliveries.get(A).status = 'Uncertain';
    return rpc(name,p);
  };
  assert.equal((await runLiveFixture(client, deps)).status, 'attention_required');
  assert.equal(sent.length, 2);
});

test('weekly coverage separates due cases from undated files outside the period without double counting', () => {
  const created = '2026-11-02T03:00:00.000Z';
  const report = buildNomBWeeklySnapshot({ week, asOf, roster, prior: [], reminders: [], facts: [
    fact('on-time', created, { documents: [{}], filedAt: '2026-11-02T04:00:00Z' }),
    fact('still-open', created),
    fact('undated', created, { documents: [{}] }),
    fact('no-owner', created, { deadlineOwner: null }),
    fact('both', created, { documents: [{}], deadlineOwner: null }),
    fact('waived', created, { waived: true }),
    fact('later', '2026-11-08T07:00:00.000Z', { documents: [{}] }),
  ] });
  assert.equal(report.unverified, 4);
  assert.deepEqual(report.scoringCoverage, { missingTime: 1, missingOwner: 1, missingBoth: 1, outsidePeriod: 1 });
  assert.deepEqual([report.totals.due, report.totals.onTime, report.totals.filed], [2, 1, 1]);
  const mail = renderNomBWeeklyMail(report, roster[0].email);
  for (const body of [mail.text, mail.html]) {
    assert.match(body, /Scored 2 of 5 cases due this week/);
    assert.match(body, /Missing filing time only: 1/);
    assert.match(body, /Missing deadline owner only: 1/);
    assert.match(body, /Both missing: 1/);
    assert.match(body, /Outside this week.*1/);
    assert.match(body, /1\/2 \(50%\)/);
  }
  report.scoringCoverage.missingBoth = 2;
  assert.doesNotMatch(renderNomBWeeklyMail(report, roster[0].email).text, /Scored .* due this week/);
  delete report.scoringCoverage;
  assert.doesNotMatch(renderNomBWeeklyMail(report, roster[0].email).text, /Scored .* due this week/);
});

test('weekly coverage distinguishes no deadlines from all deadlines unverified', () => {
  for (const facts of [[], [fact('undated', '2026-11-02T03:00:00.000Z', { documents: [{}] })]]) {
    const report = buildNomBWeeklySnapshot({ week, asOf, roster, prior: [], reminders: [], facts });
    const mail = renderNomBWeeklyMail(report, roster[0].email);
    for (const body of [mail.text, mail.html]) {
      assert.match(body, facts.length ? /Scored 0 of 1 case due this week/ : /No cases were due this week/);
      assert.doesNotMatch(body, /0\/0|NaN|100% on time/);
    }
  }
});

test('successful weekly claim still reports an earlier failure or a concurrently expired claim', async () => {
  for (const state of ['Failed', 'Uncertain']) {
    const { client, deps, sent, deliveries } = deliveryFixture();
    const rpc = client.rpc;
    client.rpc = async (name, p) => {
      if (name.endsWith('_claim')) {
        // The RPC can expire a stale Sending row while claiming a different pending user.
        deliveries.get(A).status = state;
      }
      return rpc(name,p);
    };
    const result = await runLiveFixture(client,deps);
    assert.equal(result.status, 'attention_required');
    assert.equal(result.sent, 1);
    assert.equal(result.failed + result.uncertain, 0); // Counters cover this worker only.
    assert.equal(deliveries.get(A).status, state);
    assert.equal(deliveries.get(B).status, 'Sent');
    assert.deepEqual(await runLiveFixture(client,deps), { status:'attention_required', week, sent:0 });
    assert.deepEqual(sent.map(m => m.to), [roster[1].email]);
  }
});

test('an unresolved delivery from another week does not flag a successful batch', async () => {
  const { client, deps, sent, deliveries } = deliveryFixture();
  deliveries.set('earlier', { week:'2026-10-26', status:'Uncertain' });
  const result = await runLiveFixture(client,deps);
  assert.equal(result.status, 'ok');
  assert.equal(result.sent, 2);
  assert.equal(sent.length, 2);
});

test('weekly reminders distinguish a stale checkpoint from caught-up discovery in both mail formats', () => {
  for (const [through, incomplete, pattern] of [
    ['2026-11-07 15:05:49.516652+00', true, /7 Nov 2026, 23:05 HKT/],
    ['2026-11-08T15:59:59Z', true, /8 Nov 2026, 23:59 HKT/],
    ['2026-11-08T16:00:00Z', false, /9 Nov 2026, 00:00 HKT/],
    ['2026-11-09T03:00:00Z', false, /does not verify that every scheduled scan ran/],
    [null, true, /unavailable/], ['unknown', true, /unavailable/],
    ['2026-11-09T03:00:00', true, /unavailable/],
  ]) {
    const report = Object.freeze({ ...snapshot(), remindersScanThrough: through });
    const summary = weeklyReminderSummary(report);
    assert.equal(summary.incomplete, incomplete);
    assert.match(summary.text, pattern);
    const mail = renderNomBWeeklyMail(report, roster[0].email);
    for (const content of [mail.text, mail.html]) {
      assert.ok(content.includes(summary.text));
      assert.match(content, /Counts include confirmed sends only/);
    }
    assert.equal(report.totals.remindersWeek, 1);
  }
  assert.equal(weeklyReminderSummary({ ...snapshot(), remindersCoverageIncomplete: true }).incomplete, true);
});

test('a recipient of the prior week cannot read a new publication using the prior roster', async () => {
  const { client, deps } = deliveryFixture();
  await runLiveFixture(client, deps);
  const nextWeek = '2026-11-16';
  const from = client.from.bind(client);
  let snapshotReads = 0;
  client.from = table => {
    const q = from(table);
    if (table === 'missing_nom_b_weekly_snapshots' && ++snapshotReads === 2) {
      // A publication commits after roster authorization but before the body read.
      q.maybeSingle = async () => ({ data:{ week:nextWeek, snapshot:{ week:nextWeek } } });
    }
    return q;
  };
  const request = { client, profile:{ id:A } };
  await assert.rejects(getNomBWeeklySnapshot({ week:nextWeek }, request), { status:404 });
  assert.equal(snapshotReads, 1);
});

test('latest recipients can read older weeks but the snapshot must match the requested Monday', async () => {
  const { client, deps } = deliveryFixture();
  await runLiveFixture(client, deps);
  const earlier = '2026-11-02';
  const prior = { week:earlier, snapshot:{ week:earlier } };
  const from = client.from.bind(client);
  client.from = table => {
    const q = from(table);
    if (table === 'missing_nom_b_weekly_snapshots') {
      const eq = q.eq;
      q.eq = (key, value) => {
        if (key === 'week' && value === earlier) q.maybeSingle = async () => ({ data:prior });
        return eq(key, value);
      };
    }
    return q;
  };
  const request = { client, profile:{ id:A } };
  const read = () => getNomBWeeklySnapshot({ week:earlier }, request);
  assert.deepEqual(await read(), { snapshot:prior.snapshot });
  prior.snapshot = { week };
  await assert.rejects(read(), { status:404 });
  assert.deepEqual(await getNomBWeeklySnapshot({}, request), { snapshot:snapshot() });
});

test('weekly collection crossing 13:00 HKT cannot publish or claim a report', async () => {
  const {client,deps,sent,deliveries} = deliveryFixture();
  let time = '04:59:59.999';
  deps.now = () => new Date(week + 'T' + time + 'Z');
  const collect = deps.collect;
  deps.collect = async args => {
    const data = await collect(args);
    time = '05:00:00.000';
    return data;
  };
  await assert.rejects(runLiveFixture(client,deps),{code:'NOM_B_WEEKLY_WINDOW_CLOSED'});
  assert.equal(deliveries.size,0);
  assert.equal(sent.length,0);
});

test('weekly publication crossing cutoff leaves pending rows unclaimed', async () => {
  const {client,deps,sent,deliveries} = deliveryFixture();
  let time = '04:59:59.999';
  deps.now = () => new Date(week + 'T' + time + 'Z');
  const rpc = client.rpc;
  client.rpc = async (name,args) => {
    const result = await rpc(name,args);
    if (name.endsWith('_publish')) time = '05:00:00.000';
    return result;
  };
  await assert.rejects(runLiveFixture(client,deps),{code:'NOM_B_WEEKLY_WINDOW_CLOSED'});
  assert.deepEqual([...deliveries.values()].map(r=>r.status), ['Pending','Pending']);
  assert.equal(sent.length,0);
});

for (const [description,initial,late,code] of [
  ['13:00 HKT cutoff','04:59:59.999','05:00:00.000','NOM_B_WEEKLY_WINDOW_CLOSED'],
  ['claim timeout','03:00:00.000','03:15:00.000','NOM_B_WEEKLY_CLAIM_EXPIRED'],
  ['clock reversal','03:15:00.000','03:14:59.999','NOM_B_WEEKLY_CLAIM_EXPIRED'],
]) test('weekly transport refuses a second recipient after ' + description, async () => {
  const {client,deps,sent,deliveries} = deliveryFixture();
  let time = initial;
  deps.now = () => new Date(week + 'T' + time + 'Z');
  const capture = deps.sendMail;
  deps.sendMail = async mail => { await capture(mail); time = late; };
  const rpc = client.rpc;
  const finishes = [];
  client.rpc = async (name,args) => {
    if (name.endsWith('_finish')) finishes.push([args.p_status,args.p_code]);
    return rpc(name,args);
  };
  const result = await runLiveFixture(client,deps);
  assert.equal(result.status,'attention_required');
  assert.equal(deliveries.get(A).status,'Sent');
  assert.equal(deliveries.get(B).status,'Failed');
  assert.deepEqual(finishes,[['Sent',null],['Failed',code]]);
  time = initial;
  await runLiveFixture(client,deps);
  assert.deepEqual(sent.map(mail=>mail.to),[roster[0].email]);
});

test('weekly publication requires reviewed recipients before collection or claims', async () => {
  for (const value of [undefined,'','*',approval(roster[0])+',bad',approval(roster[0])+','+approval(roster[0]),'0'.repeat(64)]) {
    const {client,deps,deliveries,sent} = deliveryFixture();
    deps.env = {...env, FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES:value};
    deps.collect = client.rpc = () => assert.fail('no collection or mutation allowed');
    await assert.rejects(runLiveFixture(client,deps), {code:'NOM_B_WEEKLY_REVIEW_REQUIRED'});
    assert.equal(deliveries.size+sent.length,0);
  }
});

test('new Salesforce matches cannot join the team report without exact account and email approval', async () => {
  for (const reviewed of [[roster[0],{...roster[1],user_id:A}],[roster[0],{...roster[1],email:roster[0].email}],[roster[0]]]) {
    const {client,deps,deliveries,sent} = deliveryFixture();
    delete deps.rosterFor;
    deps.env = {...env, FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES:reviewed.map(approval).join(',')};
    deps.gateway.query = async q => q.includes('FROM User ')
      ? roster.map(r=>({Name:r.name,Email:r.email,IsActive:true}))
      : roster.map(r=>({Buyer_Supplier_Trader__c:r.name}));
    deps.collect = async ({members}) => {
      assert.deepEqual(members.roster.map(r=>r.user_id),[A,B]);
      return snapshot();
    };
    const result = await runLiveFixture(client,deps);
    assert.equal(result.heldRecipients,1);
    await assert.rejects(getNomBWeeklySnapshot({week},{client,profile:{id:B}}), {code:'NOM_B_WEEKLY_DENIED'});
    assert.deepEqual([...deliveries.keys()],[A]);
    assert.deepEqual(sent.map(m=>m.to),[roster[0].email]);
    assert.equal((await getNomBWeeklySnapshot({week},{client,profile:{id:A}})).snapshot.totals.due,snapshot().totals.due);
  }
});

test('removing a reviewed recipient between batches skips the outstanding delivery', async () => {
  const {client,deps,deliveries,sent} = deliveryFixture();
  const rpc = client.rpc;
  client.rpc = async (name,params) => name.endsWith('_claim') ? {data:[]} : rpc(name,params);
  await runLiveFixture(client,deps);
  assert.equal(deliveries.get(B).status,'Pending');
  client.rpc = rpc;
  deps.env = {...env,FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES:approval(roster[0])};
  const result = await runLiveFixture(client,deps);
  assert.equal(result.skipped,1);
  assert.deepEqual(sent.map(m=>m.to),[roster[0].email]);
  assert.equal(deliveries.get(B).status,'Skipped');
  await assert.rejects(getNomBWeeklySnapshot({week},{client,profile:{id:B}}), {code:'NOM_B_WEEKLY_DENIED'});
});
