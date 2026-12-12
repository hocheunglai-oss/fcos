import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createReleaseEvidenceReader } from './_releaseListEvidence.js';
import { createReleaseListStore } from './_releaseListStore.js';

export const RELEASE_LIST_TESTER = 'release_list_qat_test';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const treeHash = /^[a-f0-9]{64}$/;
const qat = new URL(fcosSalesforceEnvironment('qat').instanceUrl);
const lightning = qat.hostname.replace('.my.salesforce.com', '.lightning.force.com');

function stemId(value) {
  const text = clean(value ?? '', 250);
  if (text === '') return null;
  if (/^a0H[a-zA-Z0-9]{15}$/.test(text || '')) return text;
  try {
    const url = new URL(text);
    const match = url.pathname.match(/^\/lightning\/r\/STEM__c\/(a0H[a-zA-Z0-9]{15})\/view$/);
    if ([qat.origin, 'https://' + lightning].includes(url.origin) && !url.username && !url.password && match) return match[1];
  } catch { /* invalid input */ }
  return false;
}

function testUrl(entry, target, proof) {
  if (!proof?.evidenceFingerprint || proof.withdrawn || proof.approved || proof.released) return null;
  if (target.target === 'fcos') return proof.testingUrl || null;
  return qat.origin + (entry.test_stem_id ? '/lightning/r/STEM__c/' + entry.test_stem_id + '/view' : '/lightning/page/home');
}

function clean(value, limit) {
  return typeof value === 'string' && value.trim().length <= limit ? value.trim() : null;
}

export function releaseListStatus(proof, acceptance) {
  if (proof?.withdrawn) return 'withdrawn';
  if (proof?.released) return 'released';
  if (proof?.approved) return 'production_approved';
  if (!proof?.evidenceFingerprint) return 'pending_verification';
  if (acceptance?.decision === 'accepted') return 'qat_accepted_production_hold';
  if (acceptance?.decision === 'changes_requested') return 'qat_changes_requested';
  return 'ready_for_testing';
}

export function createReleaseListHandlers({
  canManage, canTest, error, makeStore = createReleaseListStore, makeEvidenceReader = createReleaseEvidenceReader,
}) {
  async function authorize(context) {
    const administrator = canManage(context.profile);
    const tester = await canTest(context);
    if (!administrator && !tester) throw error('Release List access requires an administrator or a designated QAT tester.', 403);
    return { canManage: administrator, canAccept: tester };
  }

  return {
    async list(context) {
      const permissions = await authorize(context);
      const store = makeStore(context.client);
      const [entries, acceptances] = await Promise.all([store.listEntries(), store.listAcceptances()]);
      const readEvidence = makeEvidenceReader({ cachePublicReads:true });
      const latestByProof = new Map();
      const reviewed = new Set();
      for (const item of acceptances) {
        const key = [item.entry_id, item.target, item.revision, item.evidence_fingerprint].join(':');
        if (item.tester_id === context.profile.id) reviewed.add(key);
        if (!latestByProof.has(key)) latestByProof.set(key, item);
      }
      const projected = await Promise.all(entries.map(async entry => ({
        testSteps:entry.test_steps || '', testerLabel:entry.tester_label || '', testStem:entry.test_stem_id || '',
        id: entry.id, title: entry.title, description: entry.description, updatedAt: entry.updated_at,
        targets: await Promise.all(entry.targets.map(async target => {
          const proof = await readEvidence(target);
          const key = [entry.id, target.target, target.revision, proof?.evidenceFingerprint].join(':');
          const acceptance = latestByProof.get(key);
          return {
            ...target,
            status: releaseListStatus(proof, acceptance), testingUrl:testUrl(entry, target, proof),
            evidence: proof?.evidence || [],
            evidenceFingerprint: proof?.evidenceFingerprint || null,
            canAccept: permissions.canAccept && !!proof?.evidenceFingerprint && !proof.withdrawn && !proof.approved && !proof.released
              && !reviewed.has(key),
            acceptance: acceptance ? { outcome: acceptance.decision, notes: acceptance.notes, reviewedAt: acceptance.created_at, reviewedBy: acceptance.tester_id } : null,
          };
        })),
      })));
      return { entries: projected, ...permissions };
    },

    async save(body, context) {
      if (!(await authorize(context)).canManage) throw error('Administrator access is required to edit the Release List.', 403);
      const title = clean(body.title, 160);
      const description = clean(body.description ?? '', 3000);
      const testSteps = clean(body.testSteps ?? '', 2000);
      const testerLabel = clean(body.testerLabel ?? '', 120);
      const record = stemId(body.testStem);
      if (record === false) throw error('Use a QAT STEM link or its 18-character record ID.', 400);
      if (!title || description === null || testSteps === null || testerLabel === null
        || body.action !== 'update' || Object.hasOwn(body, 'targets')) {
        throw error('Only release descriptions and testing details can be edited.', 400);
      }
      const store = makeStore(context.client);
      const patch = { title, description, test_steps:testSteps, tester_label:testerLabel,
        test_stem_id:record, updated_by:context.profile.id };
      if (!uuid.test(body.id || '') || !Number.isFinite(Date.parse(body.expectedUpdatedAt))) throw error('Reload the release entry before editing.', 400);
      if (record && !(await store.findEntry(body.id))?.targets.some(t => t.target === 'salesforce')) {
        throw error('A QAT STEM requires a Salesforce release.', 400);
      }
      const entry = await store.updateEntry(body.id, body.expectedUpdatedAt, patch);
      if (!entry) throw error('This release entry was changed. Reload it before saving.', 409);
      return { id: entry.id };
    },

    async accept(body, context) {
      if (!(await authorize(context)).canAccept) throw error('Only designated QAT testers can record acceptance.', 403);
      const notes = clean(body.notes ?? '', 2000);
      if (!uuid.test(body.id || '') || !treeHash.test(body.evidenceFingerprint || '')
        || !['accepted', 'changes_requested'].includes(body.outcome) || notes === null) throw error('Enter a valid test outcome.', 400);
      const store = makeStore(context.client);
      const entry = await store.findEntry(body.id);
      if (entry && body.expectedUpdatedAt !== entry.updated_at) throw error('The testing details changed. Reload before recording acceptance.', 409);
      const target = entry?.targets.find(item => item.target === body.target && item.revision === body.revision);
      const proof = target && await makeEvidenceReader()(target);
      if (proof?.evidenceFingerprint !== body.evidenceFingerprint || proof.withdrawn || proof.approved || proof.released) {
        throw error('The verified test deployment or release status changed. Reload before recording acceptance.', 409);
      }
      try {
        await store.submitAcceptance({
          entryId: entry.id, target: target.target, revision: target.revision,
          evidenceFingerprint: proof.evidenceFingerprint, testerId: context.profile.id,
          decision: body.outcome, notes, expectedUpdatedAt: entry.updated_at,
        });
      } catch (failure) {
        if (['23505', '40001', 'P0002'].includes(failure.code)) throw error('The test outcome already exists or the entry changed. Reload before recording acceptance.', 409);
        throw failure;
      }
      return { recorded: true };
    },
  };
}
