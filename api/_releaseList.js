import { createReleaseEvidenceReader } from './_releaseListEvidence.js';
import { createReleaseListStore } from './_releaseListStore.js';

export const RELEASE_LIST_TESTER = 'release_list_qat_test';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const gitSha = /^[a-f0-9]{40}$/;
const treeHash = /^[a-f0-9]{64}$/;
const releaseIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/;

function clean(value, limit) {
  return typeof value === 'string' && value.trim().length <= limit ? value.trim() : null;
}

export function releaseListStatus(proof, acceptance) {
  if (proof?.released) return 'released';
  if (proof?.approved) return 'production_approved';
  if (!proof?.evidenceFingerprint) return 'pending_verification';
  if (acceptance?.decision === 'accepted') return 'qat_accepted_production_hold';
  if (acceptance?.decision === 'changes_requested') return 'qat_changes_requested';
  return 'ready_for_testing';
}

function normalizeTargets(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 2) return null;
  const targets = [];
  for (const item of input) {
    const { target, revision, releaseId, journalSha } = item || {};
    if (!['salesforce', 'fcos'].includes(target) || targets.some(t => t.target === target)) return null;
    if (revision && (typeof revision !== 'string' || !(target === 'salesforce' ? treeHash : gitSha).test(revision))) return null;
    if (releaseId && (typeof releaseId !== 'string' || !releaseIdPattern.test(releaseId))) return null;
    if (journalSha && (typeof journalSha !== 'string' || target !== 'salesforce' || !gitSha.test(journalSha))) return null;
    targets.push({ target, revision: revision || null, ...(releaseId && { releaseId }), ...(journalSha && { journalSha }) });
  }
  return targets;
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
      for (const item of acceptances) {
        const key = [item.entry_id, item.target, item.revision, item.evidence_fingerprint].join(':');
        if (!latestByProof.has(key)) latestByProof.set(key, item);
      }
      const projected = await Promise.all(entries.map(async entry => ({
        id: entry.id, title: entry.title, description: entry.description, updatedAt: entry.updated_at,
        targets: await Promise.all(entry.targets.map(async target => {
          const proof = await readEvidence(target);
          const acceptance = latestByProof.get([entry.id, target.target, target.revision, proof?.evidenceFingerprint].join(':'));
          return {
            ...target,
            status: releaseListStatus(proof, acceptance),
            evidence: proof?.evidence || [],
            evidenceFingerprint: proof?.evidenceFingerprint || null,
            canAccept: permissions.canAccept && !!proof?.evidenceFingerprint && !proof.approved && !proof.released,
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
      const targets = normalizeTargets(body.targets);
      if (!title || description === null || !targets || !['create', 'update'].includes(body.action)) throw error('Enter a title and valid release targets and revisions.', 400);
      const store = makeStore(context.client);
      const patch = { title, description, targets, updated_by: context.profile.id };
      if (body.action === 'create') {
        const entry = await store.createEntry({ ...patch, created_by: context.profile.id });
        return { id: entry.id };
      }
      if (!uuid.test(body.id || '') || !Number.isFinite(Date.parse(body.expectedUpdatedAt))) throw error('Reload the release entry before editing.', 400);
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
      const target = entry?.targets.find(item => item.target === body.target && item.revision === body.revision);
      const proof = target && await makeEvidenceReader()(target);
      if (proof?.evidenceFingerprint !== body.evidenceFingerprint || proof.approved || proof.released) {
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
