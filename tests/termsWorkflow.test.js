import { termsVisible } from '../api/_termsHandlers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeVersion,
  authorize,
  createAgreement,
  deadline,
  externalFields,
  recordsFor,
  snapshot,
  transition,
} from '../api/_termsWorkflow.js';
import { mailboxPath, createDraft } from '../api/_termsOutlook.js';
import { excerptsFor, termsRequest } from '../api/_termsManagement.js';
import { workspaceNavigation } from '../src/lib/workspaceStandards.js';

function setup() {
  const a = createAgreement({ customer: 'Example', title: 'Test', entities: ['HK', 'SG'] }, 'owner');
  const v = { id: 'v1', sha256: 'abc', clauses: [{ id: 'c', number: '1', text: 'payment' }] };
  a.versions.push(v);
  const ctx = { managerId: 'm', userId: 'm', users: [{ id: 'owner' }, { id: 'm' }] };
  const jobs = [];
  const run = (action, fields = {}) => transition(a, { action, versionId: v.id, ...fields }, ctx, jobs);
  const decision = {
    clauseId: 'c',
    risk: 'High',
    decision: 'negotiate',
    rationale: 'private',
    fallback: 'private',
    wording: 'cash',
    explanation: 'approved',
  };
  return { a, v, run, decision, ctx, jobs };
}
test('workspace registered and closed by default, including direct requests', async () => {
  assert.equal(workspaceNavigation('terms_management').to, '/terms-management');
  const profile = { id: 'owner', active: true };
  assert.throws(() => authorize('list', profile, {}));
  const env = { FCOS_TERMS_MODE: 'pilot', FCOS_TERMS_MANAGER_ID: 'm' };
  assert.throws(() => authorize('list', profile, env));
  assert.equal(authorize('list', { ...profile, id: 'm' }, env), true);
  env.FCOS_TERMS_MODE = 'enabled';
  for (const action of ['decision', 'assign', 'accept', 'approveOutput', 'renewal', 'review', 'referenceDecision']) {
    assert.throws(() => authorize(action, profile, env), { status: 403 });
  }
  await assert.rejects(termsRequest({ action: 'decision' }, { profile: { active: false } }), { status: 403 });
});
test('entity overrides are isolated and external fields exclude private material', () => {
  const { a, v, run, decision } = setup();
  run('decision', decision);
  run('decision', { ...decision, entity: 'HK', wording: 'HK only' });
  assert.equal(recordsFor(a, v, 'SG')[0].wording, 'cash');
  assert.deepEqual(externalFields(recordsFor(a, v, 'HK')), [
    { number: '1', wording: 'HK only', explanation: 'approved' },
  ]);
});
test('ambiguous evidence blocks approval, differences require justification and exact entity', () => {
  const { a, v, run, decision } = setup();
  run('review');
  run('decision', decision);
  const args = {
    entity: 'HK',
    evidenceId: 'file',
    effectiveDate: '2027-01-01',
    expiryDate: '2027-12-31',
    noticeDays: 30,
  };
  a.checks.push({ snapshot: snapshot(a, v, 'HK'), evidenceId: 'file', result: 'ambiguous' });
  assert.throws(() => run('accept', { ...args, justification: 'override' }));
  a.checks[0].result = 'different';
  assert.throws(() => run('accept', args));
  run('accept', { ...args, justification: 'Confirmed exact wording separately' });
  assert.equal(a.approvals[0].noticeDate, '2027-12-01');
  assert.equal(activeVersion(a, 'SG', '2027-01-01'), null);
  assert.equal(activeVersion(a, 'HK', '2026-12-31'), null);
  assert.equal(activeVersion(a, 'HK', '2027-06-01').versionId, 'v1');
  assert.throws(() => run('decision', decision));
  run('decision', { ...decision, entity: 'SG' });
  assert.throws(() => deadline('2027-02-30', 1));
});
test('draft requires approved current snapshot and cannot be queued twice', () => {
  const { a, v, run, decision } = setup();
  run('review');
  run('decision', decision);
  a.outputs.push({ id: 'o', kind: 'email', versionId: v.id, entity: 'HK', snapshot: snapshot(a, v, 'HK') });
  assert.throws(() => run('draft', { outputId: 'o' }));
  run('approveOutput', { outputId: 'o' });
  run('draft', { outputId: 'o' });
  assert.throws(() => run('draft', { outputId: 'o' }));
  run('decision', { ...decision, wording: 'changed' });
  assert.throws(() => run('approveOutput', { outputId: 'o' }));
});
test('mailbox scope enforced and draft transport never calls send', async (t) => {
  const { a, v, run } = setup();
  const user = { id: 'owner', email: 'owner@example.test' };
  const env = { FCOS_TERMS_MAILBOXES: JSON.stringify({ owner: { own: user.email, shared: ['desk@example.test'] } }) };
  assert.throws(() => mailboxPath(user, 'other@example.test', env), { status: 403 });
  assert.match(mailboxPath(user, 'desk@example.test', env), /desk%40/);
  const old = process.env.FCOS_TERMS_MAILBOXES;
  t.after(() => {
    if (old === undefined) delete process.env.FCOS_TERMS_MAILBOXES;
    else process.env.FCOS_TERMS_MAILBOXES = old;
  });
  Object.assign(process.env, env);
  a.files.push({ id: 'file' });
  a.outputs.push({
    id: 'o',
    fileId: 'file',
    approved: true,
    kind: 'email',
    versionId: v.id,
    entity: 'HK',
    snapshot: snapshot(a, v, 'HK'),
  });
  run('draft', { outputId: 'o' });
  const paths = [];
  await createDraft(
    a,
    a.drafts[0],
    user,
    async () => Buffer.from('Approved'),
    async (path, options) => {
      paths.push(path);
      assert.equal(options.method, 'POST');
      return { isDraft: true, id: 'abcd' };
    },
  );
  assert.deepEqual(paths, ['/users/owner%40example.test/messages']);
});
test('selected analysis redacts email and excludes internal strategy', () => {
  const { a, v, run, decision } = setup();
  run('decision', decision);
  v.clauses[0].text = 'Customer example@example.test';
  const excerpts = excerptsFor(v, 0, [
    { kind: 'bimco', clauses: [], positions: [{ clauseId: 'a', wording: 'preferred', fallback: 'private' }] },
  ]);
  assert.doesNotMatch(JSON.stringify(excerpts), /private|@example/);
  assert.equal(excerpts[1].text, 'preferred');
});

test('dedicated review reader discards mutation payload and cron rejects unauthorised clients', async () => {
  const { termsHandlers } = await import('../api/_termsHandlers.js');
  const handlers = termsHandlers({
    requireCronAuthorization() {
      throw new Error('unauthorised');
    },
  });
  await assert.rejects(handlers.termsReviewCron({}, {}), /unauthorised/);
  await assert.rejects(handlers.termsReviewList({ action: 'create' }, {}, { profile: { active: false } }), {
    status: 403,
  });
});

test('pending sent copy lookups retry without constructing a draft', async (t) => {
  const { termsWorker } = await import('../api/_termsManagement.js');
  const original = process.env.FCOS_TERMS_MODE;
  t.after(() => {
    if (original === undefined) delete process.env.FCOS_TERMS_MODE;
    else process.env.FCOS_TERMS_MODE = original;
  });
  process.env.FCOS_TERMS_MODE = 'pilot';
  for (const type of ['track', 'draft', 'alert']) {
    let writes = 0;
    const client = {
      rpc: async (name) => {
        assert.equal(name, 'terms_claim');
        return { data: [{ id: 'j', attempts: 1, record_id: 'a', task: { type } }] };
      },
      from(table) {
        if (table === 'terms_records')
          return {
            select() {
              return this;
            },
            eq() {
              return this;
            },
            single() {
              return { error: { code: 'failure' } };
            },
          };
        assert.equal(table, 'terms_jobs');
        return {
          update(values) {
            writes++;
            assert.equal(values.status, type === 'track' ? 'pending' : 'unconfirmed');
            return this;
          },
          eq() {
            return this;
          },
        };
      },
    };
    await termsWorker(client, () => false);
    assert.equal(writes, 1);
  }
});

test('AI mail suggestions are limited to selected clause IDs and omit internal notes', async () => {
  const { suggestClauses } = await import('../api/_termsManagement.js');
  const { suggestedIds } = await suggestClauses(
    'Terms from contact@example.test',
    [{ id: 'one', text: 'Invoice terms', assessment: { reasoning: 'PRIVATE' }, number: '9' }],
    {
      model: 'fixture',
      apiKey: 'fixture',
      fetchImpl: async (_, options) => {
        assert.doesNotMatch(options.body, /PRIVATE|contact@example/);
        assert.equal(JSON.parse(options.body).store, false);
        return {
          ok: true,
          json: async () => ({
            output: [{ content: [{ type: 'output_text', text: '{"ids":["one","one","wrong"]}' }] }],
          }),
        };
      },
    },
  );
  assert.deepEqual(suggestedIds, ['one']);
});

test('terms navigation requires an active, granted pilot identity even for administrators', () => {
  const manager = { id: 'm', active: true, user_type: 'administrator' };
  const env = { FCOS_TERMS_MODE: 'pilot', FCOS_TERMS_MANAGER_ID: 'm' };
  assert.equal(termsVisible(manager, true, env), true);
  assert.equal(termsVisible(manager, false, env), false);
  assert.equal(termsVisible(manager, true, {}), false);
  assert.equal(termsVisible({ ...manager, active: false }, true, env), false);
  assert.equal(termsVisible({ ...manager, id: 'other' }, true, env), false);
  assert.equal(termsVisible(manager, true, { FCOS_TERMS_MODE: 'pilot' }), false);
});

test('deployment-bound identity rejects other users, conflicting settings and attempted widening', async () => {
  const {createHash} = await import('node:crypto');
  const manager = {id:'local-manager',active:true};
  const env = {FCOS_TERMS_MODE:'pilot',FCOS_TERMS_MANAGER_SHA256:createHash('sha256').update(manager.id).digest('hex')};
  assert.equal(termsVisible(manager,true,env),true);
  assert.equal(authorize('list',manager,env),true);
  for (const [user,settings] of [[{...manager,id:'other'},env],[manager,{...env,FCOS_TERMS_MANAGER_ID:'other'}],
    [manager,{...env,FCOS_TERMS_MODE:'enabled'}],[manager,{...env,FCOS_TERMS_MANAGER_SHA256:'invalid'}]]) {
    assert.equal(termsVisible(user,true,settings),false);
    assert.throws(()=>authorize('list',user,settings),/access disabled/);
  }
});
