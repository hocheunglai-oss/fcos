import { digest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal } from './journal.mjs';
import { rollbackOwnerScope } from './outlook-devee-wire.mjs';

// A separate rehearsal. No earlier install, approval or hosted lease is reusable.
export const pair = Object.freeze({
  applicationSha: '1e30b4b3470bb8952b9ca49e0a46c8f78c19dc02',
  bridgeSha: '03b89b321e0ac93b43485cc1df3e26ac5cce7988',
  live: Object.freeze({ sha: 'f8c2d64b9f8b33631c5ee7507083d06bbd323aee', deploymentId: 'dpl_EWNkTPHMSQxd2sHZWPrg5KA2JYk6' }),
  predecessor: Object.freeze({controllerSha: '498b77b83caad8f6c08e0794971058de68b255ce', deploymentId: 8886685730, databaseReceiptId: 408}),
  projectId: 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr',
  origin: 'https://fcos-outlook-startup-pilot.vercel.app',
  priorAttempt: Object.freeze({
    manifestHash: '210802952e960fd64b9eddf50aa28f153c064f0c1ed66fcfb3dde9133feb5eff',
    terminalHash: '012f09979cdf281d9454c0aace8deae8c1030e9c955d5e99b98b8514bcc115ca',
    removalReceipt: 8886941363,
  }),
  mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
  actorId: rollbackOwnerScope.actorId, cases: rollbackOwnerScope.cases,
  bridgeBody: '58504812801575269270547a86e0cc4c690b1262aff3d7de04476be32f0339e7',
  bridgeTest: '398cf7eaf930e54d5bc28862fe1e897bf3d8308017f65d883f94386e604a4e68',
  pilotSha256: '71a0352ac433830998d545ebafa276b22aa3c8f19619cdc790ddc78520bf4016',
  clientIdSha256: '740dffb16c9166021279f02cb49a4dd803abef2dfdfdad0af6ed49f20efa00df',
  metadata: Object.freeze({
    checkedAt: '2026-12-27T18:32:02.760Z',
    validationDigest: 'e15344ef5748771dd03191985afd36adf2c65f9553884a6865ab2a73fcc6d448',
    installSha256: '2ffdb6b521447063002eb45120c1a70301e23d7fe579863bf546cc61cbeb71da',
    removeSha256: 'b067fb3b701bdb447e8884ca4470397e6f5eb175542be8f6bfc7a89b13219f81',
    classHashes: Object.freeze({ FCOSDeveeNomBRollback: '8152cbc1af80ef906388973883edddd2a443a1284d7f198bfea3593cd95bc93a', FCOSDeveeNomBRollbackTest: '4c4de283d8feb12b4375c2f537584765f1bef227791311aec5e6c7102bb2a8b1' }),
    qualifiedInstallJob: '0AfHF000007Snkx0AC',
  }),
  workerSha256: '4c0e90ea1cd8980d650b686da3c72efb58b6889d31128a8ff4aef973d4921be2',
});
export const pairHash = digest(pair);
export const pairHandoverId = sha => 'fcos-nomb578-split-' + sha.slice(0, 12);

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

  // The earlier scope stopped during enrollment. Require its exact closed
  // journal, including cleanup and removal, before starting a distinct run.
  const { manifestHash } = pair.priorAttempt;
  const original = new DeploymentJournal({ github, manifestHash, actorIds: [265701760],
    releaseId: 'outlook-devee-rollback-' + manifestHash.slice(0, 24) });
  assertClosedPairAttempt(await original.read());
}

export function assertClosedPairAttempt(records) {
  const { terminalHash, removalReceipt } = pair.priorAttempt;
  const final = records.at(-1), clean = records.at(-4), enrollment = records.at(-6);
  check(records.length === 15 && final?.id === removalReceipt && final.payload.recordHash === terminalHash
    && final.payload.event === 'outlook_devee_rollback_metadata.result' && final.payload.data.outcome === 'verified'
    && final.payload.data.operationId?.endsWith(':remove') && clean?.id === 8886912049
    && clean.payload.data.operationId?.endsWith(':fixtures-cleanup')
    && ['exactFixtureIdsRemoved', 'noOpenSession', 'noResidualFiles', 'noResidualGrants', 'noResidualLicenses',
      'noResidualScopes', 'pilotInactive'].every(key => clean.payload.data.result?.[key] === true)
    && enrollment?.id === 8886900246 && enrollment.payload.data.result?.status === 'partial'
    && !records.some(row => [':access-on', ':data-on', ':jwt'].some(suffix =>
      row.payload.data.operationId?.endsWith(suffix))), 'DEVEE_PAIR_PREVIOUS_ATTEMPT_UNRESOLVED');
}
