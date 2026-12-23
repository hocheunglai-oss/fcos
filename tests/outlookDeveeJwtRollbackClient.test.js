import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { runDeveeJwtRollback } from '../scripts/lib/rapid-release/outlook-devee-jwt-rollback-client.mjs';

const org = fcosSalesforceEnvironment('devee');
const actor = '005HF000006agBlYAI';
const ids = ['a01000000000000001', 'a01000000000000002', 'a01000000000000003'];
const files = ['NOM B email body.pdf', 'FCOS-DEVEE-synthetic-NOM-B.pdf'].map((filename, i) => {
  const bytes = Buffer.from(`%PDF-synthetic-${i}`);
  return { filename, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), nominationId: ids[i] };
});
const json = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => value });
function setup({ badIdentity = false, negativeStatus = 403, swappedStatus, positiveStatus, userinfoStatus = 200, invalidProof = false, revokeFails = false } = {}) {
  const calls = [];
  let posts = 0;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/userinfo')) return json({ organization_id: org.orgId, user_id: badIdentity ? 'wrong' : actor,
      preferred_username: 'fcos-nom-b-filing@cosulich.com.hk.devee' }, userinfoStatus);
    if (url.endsWith('/revoke')) return json({}, revokeFails ? 500 : 200);
    const sent = JSON.parse(opts.body).files;
    posts++;
    if (posts === 1) assert.equal(sent[0].nominationId, ids[2]);
    if (posts === 2) assert.deepEqual(sent.map(f => f.nominationId), [ids[1], ids[0]]);
    if (posts <= 2) return json({ code: 'DEVEE_ROLLBACK_REFUSED' }, posts === 2 ? swappedStatus ?? negativeStatus : negativeStatus);
    assert.deepEqual(sent.map(f => f.nominationId), ids.slice(0, 2));
    if (positiveStatus) return json({ privateProviderResponse: 'DO_NOT_COPY' }, positiveStatus);
    return json({ rolledBack: true, cases: files.map(f => ({ nominationId: f.nominationId, sha256: f.sha256,
      bytes: invalidProof ? 0 : f.bytes.length, receivedVerified: true })) });
  };
  const args = { files, unrelatedNominationId: ids[2], clientId: 'test-client', privateKey: 'test-key', fetchImpl,
    requestSalesforceJwtToken: async options => {
      assert.equal(options.username, 'fcos-nom-b-filing@cosulich.com.hk.devee');
      return { access_token: 'synthetic-test-token', id: `${org.instanceUrl}/id/${org.orgId}/${actor}`, instance_url: org.instanceUrl };
    } };
  return { args, calls };
}

test('verifies identity, both refusals and exact rollback proofs, then revokes', async () => {
  const { args, calls } = setup();
  const result = await runDeveeJwtRollback(args);
  assert.equal(result.rolledBack, true);
  assert.equal(calls.filter(c => c.url.endsWith('/v1')).length, 3);
  assert.ok(calls.at(-1).url.endsWith('/revoke'));
});
for (const [options, expected] of [
  [{ badIdentity: true }, 'DEVEE_ROLLBACK_IDENTITY_INVALID'],
  [{ negativeStatus: 200 }, 'DEVEE_ROLLBACK_NEGATIVE_NOT_REFUSED'],
  [{ invalidProof: true }, 'DEVEE_ROLLBACK_UNVERIFIED'],
  [{ revokeFails: true }, 'DEVEE_ROLLBACK_REVOCATION_UNVERIFIED'],
]) test(`fails closed and revokes: ${expected}`, async () => {
  const { args, calls } = setup(options);
  await assert.rejects(runDeveeJwtRollback(args), { message: expected });
  assert.ok(calls.at(-1).url.endsWith('/revoke'));
});
test('rejects changed bytes before authentication', async () => {
  const { args, calls } = setup();
  args.files = [{ ...files[0], bytes: Buffer.from('%PDF-changed') }, files[1]];
  await assert.rejects(runDeveeJwtRollback(args), { message: 'DEVEE_ROLLBACK_INPUT_INVALID' });
  assert.equal(calls.length, 0);
});

test('preserves the failed post-login check and records revocation separately', async () => {
  for (const [options, stage, httpStatus] of [
    [{ userinfoStatus: 401 }, 'userinfo', 401],
    [{ negativeStatus: 500 }, 'unrelated-denial', 500],
    [{ swappedStatus: 404 }, 'swapped-denial', 404],
    [{ positiveStatus: 403 }, 'filing', 403],
    [{ invalidProof: true }, 'rollback-proof', 200],
  ]) {
    const { args, calls } = setup({ ...options, revokeFails: true });
    await assert.rejects(runDeveeJwtRollback(args), error => {
      assert.notEqual(error.message, 'DEVEE_ROLLBACK_REVOCATION_UNVERIFIED');
      assert.deepEqual(error.diagnostic, { stage, revocation: 'unverified', httpStatus });
      assert.doesNotMatch(JSON.stringify(error.diagnostic), /DO_NOT_COPY|synthetic-test-token/u);
      return true;
    });
    assert.equal(calls.filter(call => call.url.endsWith('/revoke')).length, 1);
  }
});
