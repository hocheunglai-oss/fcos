import { digest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal } from './journal.mjs';
import { rollbackOwnerScope } from './outlook-devee-wire.mjs';

// A separate rehearsal. No earlier install, approval or hosted lease is reusable.
export const pair = Object.freeze({
  applicationSha: '1e30b4b3470bb8952b9ca49e0a46c8f78c19dc02',
  bridgeSha: '03b89b321e0ac93b43485cc1df3e26ac5cce7988',
  live: Object.freeze({ sha: 'f8c2d64b9f8b33631c5ee7507083d06bbd323aee', deploymentId: 'dpl_EWNkTPHMSQxd2sHZWPrg5KA2JYk6' }),
  predecessor: Object.freeze({controllerSha: 'c6dd1387889e9c91f9f7f41ece3b25e7cbcf063e', deploymentId: 8892494528, databaseReceiptId: 412}),
  projectId: 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr',
  origin: 'https://fcos-outlook-startup-pilot.vercel.app',
  priorAttempt: Object.freeze({
    manifestHash: 'cbfa44038e98e3d03f8dc7d89bbf4527419a060fd5c203d8f7e94e939eaedf6b',
    terminalHash: 'fe228b653ea4f03df70c439afa1fc76117d8fe02a06e623ff59e8b69ed03004c',
    removalReceipt: 8892824371,
  }),
  mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
  actorId: rollbackOwnerScope.actorId, cases: rollbackOwnerScope.cases,
  bridgeBody: '58504812801575269270547a86e0cc4c690b1262aff3d7de04476be32f0339e7',
  bridgeTest: '398cf7eaf930e54d5bc28862fe1e897bf3d8308017f65d883f94386e604a4e68',
  pilotSha256: '71a0352ac433830998d545ebafa276b22aa3c8f19619cdc790ddc78520bf4016',
  clientIdSha256: '740dffb16c9166021279f02cb49a4dd803abef2dfdfdad0af6ed49f20efa00df',
  metadata: Object.freeze({
    checkedAt: '2026-12-28T02:23:22.916Z',
    validationDigest: 'a7b11ff55f293fec98a1338a8dc9729d78733bd7088f36f3176d9e24367063d8',
    installSha256: '2430c54f1e7a3cee0c07915d52752df11537414083fd808161aae2832a94c35f',
    removeSha256: 'b067fb3b701bdb447e8884ca4470397e6f5eb175542be8f6bfc7a89b13219f81',
    classHashes: Object.freeze({ FCOSDeveeNomBRollback: 'f746f66b75c60d062ed1f9b4ecde4957353e83cb79453fc9ef41581a6594599e', FCOSDeveeNomBRollbackTest: 'a85bc30e6d5df482d7eab0ae98e034995faa434175c2fec221f120c41c677943' }),
    qualifiedInstallJob: '0AfHF000007Srrl0AC',
  }),
  workerSha256: '90c92df56d82fa567e7d4aeb508dac54ab321efe735cb990214ccf67d564e80a',
});
export const pairHash = digest(pair);
export const pairHandoverId = sha => 'fcos-nomb578-route-' + sha.slice(0, 12);

export function assertPairParent(parent, previous) {
  check(Object.entries(pair.predecessor).every(([k,v]) => parent?.[k] === v)
    && previous?.plan?.candidateSha === pair.live.sha && previous.plan.previousProductionId === pair.live.deploymentId,
  'DEVEE_PAIR_WRONG_PREDECESSOR');
}

export async function verifyPairHistory(github) {
  const ref = '/repos/' + targets().repository;
  const pins = [
    [8799552288, 265701760, '302381089e617e328c586cae8701a91f562d615ebcaddd4d56cd99d4f1b8ac9c'],
    [8799655237, 265701760, 'c1f96c09f6cdf149344f9aed4698da2a5e62e79b7c04711b23a5aa03e9fd10ac'],
    [8799716390, 265701760, 'e3895d18430bb1951b6dc023bb067ec9056d3e6a5fd045ef86ff988fb422e53b'],
    [8884730518, 41898282, 'a409fab8d74a4b4a4a7e3c5d5db538e3cf12e52af278f9251df9924a4253f64c'],
    [8885217743, 41898282, 'ad0de4edbed585bcefe8452cba41aa1452bba35173b11209474e8551e7b28a20'],
  ];
  const [jwt, cleanup, removal, stage, installed] = await Promise.all(pins.map(async ([id, actor, hash]) => {
    const row = await github.read(ref + '/deployments/' + id);
    check(row?.id === id && row.creator?.id === actor && row.payload?.recordHash === hash,
      'DEVEE_PAIR_EVIDENCE_CHANGED');
    return row;
  }));
  const old = cleanup.payload.data.result;
  check(jwt.payload.releaseId === cleanup.payload.releaseId && jwt.payload.releaseId === removal.payload.releaseId
    && jwt.payload.data.result.passed === false && removal.payload.data.outcome === 'verified'
    && ['exactFixtureIdsRemoved','noOpenSession','noResidualFiles','noResidualGrants','noResidualLicenses',
      'noResidualScopes','pilotInactive'].every(key => old?.[key] === true)
    && stage.sha === pair.applicationSha && stage.payload.event === 'smoke.passed' && stage.payload.data.businessWrites === 0
    && stage.payload.data.deploymentId === 'dpl_ECoYejKrcwQKJ3Ji5w7JPM6BxGTJ'
    && installed.sha === pair.bridgeSha && installed.payload.event === 'release.complete', 'DEVEE_PAIR_EVIDENCE_CHANGED');

  // The prior DEVEE identity GET returned HTTP 400. Require its exact closed
  // journal, including cleanup and removal, before starting a distinct run.
  const { manifestHash } = pair.priorAttempt;
  const original = new DeploymentJournal({ github, manifestHash, actorIds: [265701760],
    releaseId: 'outlook-devee-rollback-' + manifestHash.slice(0, 24) });
  assertClosedPairAttempt(await original.read());
}

export function assertClosedPairAttempt(records) {
  const { terminalHash, removalReceipt } = pair.priorAttempt;
  // Validate the terminal hash of the authenticated journal and the critical
  // effects. A failed exchange alone is never evidence of cleanup.
  const result = (index, id, operation) => {
    const row = records[index];
    if (row?.id === id && row.payload.event?.endsWith('.result')
      && row.payload.data.operationId?.endsWith(':' + operation)) return row.payload.data;
    return null;
  };
  const enrolled = result(14, 8892696392, 'enroll');
  const jwt = result(16, 8892728634, 'jwt');
  const clean = result(22, 8892789809, 'fixtures-cleanup');
  const removed = result(25, removalReceipt, 'remove');
  check(records.length === 26 && records[25].payload.recordHash === terminalHash
    && records[25].payload.event === 'outlook_devee_rollback_metadata.result'
    && removed?.outcome === 'verified' && removed.jobId === '0AfHF000007Srq90AC'
    && enrolled?.result?.status === 'complete' && enrolled.result.noAccountAccess === true
    && jwt?.result?.passed === false
    && result(19, 8892750857, 'access-off') && result(21, 8892780857, 'data-off')
    && ['exactFixtureIdsRemoved', 'noOpenSession', 'noResidualFiles', 'noResidualGrants', 'noResidualLicenses',
      'noResidualScopes', 'pilotInactive'].every(key => clean?.result?.[key] === true),
  'DEVEE_PAIR_PREVIOUS_ATTEMPT_UNRESOLVED');
}
