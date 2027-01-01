import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

export const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export const digest = value => createHash('sha256').update(Buffer.isBuffer(value) || typeof value === 'string' ? value : canonical(value)).digest('hex');
export const isDigest = value => /^[a-f0-9]{64}$/u.test(value || '');
export function requireCondition(value, code) { if (!value) throw Object.assign(new Error(code), { code }); }

export const revisionFixtureHashes = Object.freeze([
  '7063a685449a99e920f30994d8ced203b42a918d2808c6402bfc9e39559a5fca',
  '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f',
]);

const org = fcosSalesforceEnvironment('devee');
export const deveeRollbackMetadata = Object.freeze({
  orgId: org.orgId,
  qualifiedInstallJob: '0AfHF000007RVF40AO',
  installSha256: 'd4d1660b69b91b5177d87b17df1bfe35359b43507070aad9b7b4d6771e47ee20',
  removeSha256: 'c0e1a01585cc2130c43d344d8dcce40b388c3a40736c4564af653ae4c3b274f3',
});
export const rollbackOwnerScope = Object.freeze({
  reviewedScope: '6bc454a5a90ba8848748888334923b8db2c37d3a9da3bb80fca2c7dcbafd86d1',
  candidateSha: '8ea9afa2c2f7303931a18af2e8a27cdf643dccc9',
  liveDeployment: 'dpl_Ap7fN91A9jxvHRvkD9urbRER9sN9',
  reviewedPredecessor: 8751188271,
  actorId: '005HF000006agBlYAI',
  cases: Object.freeze([
    '09699b78814238ed457859edd937e000ae4e5aa1d945466cfab612bb9bb74adf',
    '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f',
  ]),
});
export const rollbackScopeHash = digest({ scope: rollbackOwnerScope, metadata: deveeRollbackMetadata });
export const pr542DeveeRehearsal = Object.freeze({
  applicationSha: '305c034b57f953001d2c338afb15d0669ee4a5c7',
  predecessorReceipt: 8789922400,
  predecessorController: 'bd6e39937da348dd3e2226200a8ef52455b8ecc2',
  cleanupControllerReceipt: 8787460629,
  cleanupController: '2969bd0c100746eb04f9a53d017664b52c36ec75',
  cleanupReceipt: 8781657478,
  priorRehearsal: Object.freeze({
    scopeHash: '18e04e1f4167d58406b1c8ba980b3f279b7447492c64d44f31ec8d3b015b4b84',
    startReceipt: 8790176306,
    jwtIntentReceipt: 8790355931,
    jwtResultReceipt: 8790391422,
    jwtResultHash: '66d54eb731aced4fe094288caff3bb8c084633618c948f86d9da9931f123cfbf',
    fixtureCleanupReceipt: 8790541756,
    metadataRemovalReceipt: 8790632253,
    metadataRemovalJob: '0AfHF000007RuGc0AK',
    metadataRemovalHash: '1e7849448261e1a3e9166a98e611c16b7095af08b251e679887c4831a7028acf',
  }),
  mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
});
export const pr542DeveeRehearsalScopeHash = digest({
  scope: rollbackOwnerScope, metadata: deveeRollbackMetadata, pilot: pr542DeveeRehearsal,
});
