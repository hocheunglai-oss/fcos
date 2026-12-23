import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

export const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export const digest = value => createHash('sha256').update(Buffer.isBuffer(value) || typeof value === 'string' ? value : canonical(value)).digest('hex');
export const isDigest = value => /^[a-f0-9]{64}$/u.test(value || '');
export function requireCondition(value, code) { if (!value) throw Object.assign(new Error(code), { code }); }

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
  predecessorReceipt: 8785985255,
  predecessorController: 'bf06a58866561b332fa8a50f4d79e0dd7a068451',
  interveningController: '2969bd0c100746eb04f9a53d017664b52c36ec75',
  cleanupControllerReceipt: 8784094693,
  cleanupController: '71b20dc9a9dfbe7e632d2883a5cc592e53dd15ec',
  cleanupReceipt: 8781657478,
  priorRehearsal: Object.freeze({
    scopeHash: '1a12e72a2c77adade175c2ea9df35bf4be259739917e645e968b9fcc601df8b5',
    startReceipt: 8786652004,
    fixtureCleanupReceipt: 8786957595,
    metadataRemovalReceipt: 8787034707,
    metadataRemovalJob: '0AfHF000007Rq6X0AS',
    metadataRemovalHash: '09d68b6ebe8a2715bdcd5c7895621167cd0ba174afce8455715006b117c1ff79',
  }),
  mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
});
export const pr542DeveeRehearsalScopeHash = digest({
  scope: rollbackOwnerScope, metadata: deveeRollbackMetadata, pilot: pr542DeveeRehearsal,
});
