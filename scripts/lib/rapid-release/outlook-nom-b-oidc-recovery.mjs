import { setTimeout as delay } from 'node:timers/promises';
import { digest, requireCondition as check, targets } from './contract.mjs';

export const originalNomBStore = Object.freeze({
  run: 52530034233,
  controller: 'cd6cd7d5598a20ae98b452327921da515522dbc9',
  dispatcher: 'a32682f0b654472e67eb8ab427de57d257979c85',
  requestHash: 'a2fb90922ad601dc7d4e94f764b35f582247c48a3062f668fb6276fd3c76c6e3',
  planHash: 'c3a36be6b2ced03cbcc2b21f721cacc87d0c933cbb631ab7d9176764c1bd1fee',
  operation: '867cca6dddb2ba502c9733ea6f14dcb5f59e44a57173efd7dafb945220075781',
  storeId: 'store_KrdwVHhN8QwfU8kP',
  predecessor: 8931699303,
  installedReceipt: 8929494744,
  releaseId: 'nom-b-protected-fixture-a2fb90922ad601dc7d4e94f764b35f582247c48a3062f668fb6276fd3c76c6e3',
});

const prefix = [
  [8931788420, 'e139ecc07403be15a1e1568ada1a5cc8a192b4a21c8c353d25d13d3cef6b137a', 'outlook_nom_b_protected_fixture.run'],
  [8931797925, 'af15532c69cf31457ac5a5a03778356e5796bc1e953111c893bf4928e7e5edd0', 'outlook_nom_b_isolated_host.intent'],
];

export function isOriginalNomBStorePendingChain(chain) {
  const p = originalNomBStore;
  return Array.isArray(chain) && chain.length === 2 && chain.every((row, sequence) => {
    const { recordHash, ...body } = row.payload ?? {};
    const [id, hash, event] = prefix[sequence];
    return row.id === id && row.sha === p.controller && row.creator?.id === 41898282
      && body.sequence === sequence && body.event === event && body.releaseId === p.releaseId
      && body.manifestHash === p.requestHash && recordHash === hash && digest(body) === hash;
  }) && chain[0].payload.data.runId === p.run && chain[1].payload.data.planHash === p.planHash
    && chain[1].payload.data.operationId === p.operation && chain[1].payload.data.action === 'claim-store';
}

const oidcIntent = 'outlook_nom_b_isolated_host_oidc.intent';
const oidcResult = 'outlook_nom_b_isolated_host_oidc.result';

function originalUpgradeScope(runId) {
  const p = originalNomBStore;
  const scope = { storeId: p.storeId, planHash: p.planHash, originalRun: p.run, runId };
  return { ...scope, operationId: digest({ ...scope, purpose: 'oidc-upgrade' }) };
}

export function isOriginalNomBStoreContinuation(chain, previousRunId) {
  const p = originalNomBStore;
  return Number.isSafeInteger(previousRunId) && previousRunId > p.run
    && [3, 4].includes(chain?.length) && isOriginalNomBStorePendingChain(chain.slice(0, 2))
    && chain.slice(2).every((row, index) => {
      const { recordHash, ...body } = row.payload ?? {};
      return Number.isSafeInteger(row.id) && row.id > chain[index + 1].id
        && row.sha === p.controller && row.creator?.id === 41898282
        && body.sequence === index + 2 && body.event === [oidcIntent, oidcResult][index]
        && body.previousHash === chain[index + 1].payload.recordHash && body.releaseId === p.releaseId
        && body.manifestHash === p.requestHash && digest(body) === recordHash && body.data && typeof body.data === 'object'
        && digest(body.data) === digest(originalUpgradeScope(previousRunId));
    });
}

export async function verifyOriginalNomBStoreRun({ github }) {
  const p = originalNomBStore;
  const base = '/repos/' + targets().repository + '/actions/runs/' + p.run;
  const owner = user => user?.id === 265701760 && user.login === targets().account;
  const [run, jobs, approvals, pending] = await Promise.all([
    github.read(base), github.read(base + '/attempts/1/jobs?per_page=100'),
    github.read(base + '/approvals'), github.read(base + '/pending_deployments'),
  ]);
  check(run.id === p.run && run.run_attempt === 1 && run.head_branch === 'main' && run.head_sha === p.dispatcher
    && run.repository?.id === 1278654816 && run.event === 'workflow_dispatch'
    && owner(run.actor) && owner(run.triggering_actor) && run.status === 'completed' && run.conclusion === 'failure'
    && run.display_title === 'FCOS NOM B protected fixture ' + p.requestHash + ' ' + p.controller
    && String(run.path).split('@')[0] === '.github/workflows/fcos-outlook-nom-b-protected-fixture.yml'
    && jobs.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => job.run_id === p.run && job.run_attempt === 1 && job.status === 'completed')
    && jobs.jobs.filter(job => job.name === 'preflight' && job.conclusion === 'success').length === 1
    && jobs.jobs.filter(job => job.name === 'rehearse' && job.conclusion === 'failure').length === 1
    && pending.length === 0 && approvals.length === 1 && owner(approvals[0].user) && approvals[0].state === 'approved'
    && approvals[0].environments?.length === 1 && approvals[0].environments[0]?.id === 23178773471
    && approvals[0].comment === 'Approve only NOM B protected fixture preparation ' + p.requestHash + ' under ' + p.controller
      + '. Keep Production filing off and both Previews protected.',
  'NOM_B_OIDC_ORIGINAL_RUN_CHANGED');
}

// A second read may resolve the original update, but never performs an update
// after its acknowledgement is lost. No new store is accepted.
export async function recoverOriginalNomBStore({ journal, readConnection, submitUpgrade, authorize, runId, previousRunId, wait = delay }) {
  const p = originalNomBStore, chain = await journal.read();
  check(Number.isSafeInteger(runId) && (previousRunId === undefined
    ? runId > p.run && isOriginalNomBStorePendingChain(chain)
    : runId > previousRunId && isOriginalNomBStoreContinuation(chain, previousRunId)),
    'NOM_B_OIDC_ORIGINAL_INTENT_CHANGED');
  const scope = originalUpgradeScope(previousRunId ?? runId);
  let previousHash = chain.at(-1).payload.recordHash;
  function checked(state) {
    check(state?.id === p.storeId && state.private === true && state.project === targets().projectId
      && state.team === targets().teamId && state.environments?.length === 1 && state.environments[0] === 'production',
    'NOM_B_OIDC_ORIGINAL_CONNECTION_CHANGED');
    return state;
  }
  if (previousRunId === undefined) {
    await authorize();
    const before = checked(await readConnection());
    check(before.oidc === false && before.staticToken === true, 'NOM_B_OIDC_EXPECTED_LEGACY_LINK_MISSING');
    const intent = await journal.append(oidcIntent, scope, { expectedPreviousHash: previousHash });
    previousHash = intent.payload.recordHash;
    await authorize();
    try { await submitUpgrade(); }
    catch { /* Resolve the original command through native readback only. */ }
  }
  const tryRead = async () => {
    await authorize();
    try { return checked(await readConnection()); }
    catch { return undefined; }
  };
  let after = await tryRead();
  for (const ms of [2000, 4000, 8000, 15000]) {
    if (after?.oidc === true && after.staticToken === false) break;
    await wait(ms);
    after = await tryRead();
  }
  check(after?.oidc === true && after.staticToken === false, 'NOM_B_OIDC_UPGRADE_OUTCOME_UNRESOLVED');
  if (chain.at(-1).payload.event !== oidcResult) {
    await journal.append(oidcResult, scope, { expectedPreviousHash: previousHash });
  }
  // The original store intent remains for the qualified provisioner to adopt.
  return { originalStore: p.storeId, oidc: true };
}
