export const EXCEPTION_REVIEW_WORKFLOW_BATCH_SIZE = 500;

const salesforceId = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The primary scan can span multiple pages, while the workflow endpoint accepts
// at most 500 per read. Publish one complete result, never a partial batch map.
export async function readExceptionReviewWorkflow(stemIds, { invoke, isCurrent = () => true }) {
  const ids = [...new Set(stemIds.filter(id => typeof id === 'string')
    .map(id => id.trim()).filter(id => salesforceId.test(id)))];
  const batches = ids.length
    ? Array.from({ length: Math.ceil(ids.length / EXCEPTION_REVIEW_WORKFLOW_BATCH_SIZE) }, (_, index) =>
      ids.slice(index * EXCEPTION_REVIEW_WORKFLOW_BATCH_SIZE, (index + 1) * EXCEPTION_REVIEW_WORKFLOW_BATCH_SIZE))
    : [[]]; // An empty scan still needs the active owner directory.
  const byStemId = {};
  const owners = new Map();

  for (const batch of batches) {
    if (!isCurrent()) return null;
    const response = await invoke('exceptionReviewWorkflowList', { stemIds: batch }, { cache: false });
    if (!isCurrent()) return null;
    const data = response?.data;
    if (data?.error) throw new Error(data.error);
    if (!record(data?.byStemId) || !Array.isArray(data?.ownerOptions)) {
      throw new Error('Exception workflow data could not be loaded.');
    }
    const requested = new Set(batch);
    for (const [id, workflow] of Object.entries(data.byStemId)) {
      if (!requested.has(id) || !record(workflow)) throw new Error('Exception workflow data could not be loaded.');
      byStemId[id] = workflow;
    }
    for (const owner of data.ownerOptions) {
      if (!record(owner) || typeof owner.id !== 'string' || !owner.id.trim()) {
        throw new Error('Exception workflow owners could not be loaded.');
      }
      owners.set(owner.id, owner);
    }
  }
  return { byStemId, ownerOptions: [...owners.values()] };
}

export async function completeExceptionScan(first, payload, invoke, isCurrent) {
  const rows = [];
  const seen = new Set();
  let page = first;
  const incomplete = () => { throw new Error('Incomplete Salesforce exception scan. Refresh the review.'); };
  while (isCurrent()) {
    if (!Array.isArray(page?.recentStems) || page.error) incomplete();
    if (first.stemTotal != null && page.stemTotal !== first.stemTotal - rows.length) incomplete();
    for (const row of page.recentStems) {
      if (first.stemTotal != null && (!row?.Id || seen.has(row.Id))) incomplete();
      seen.add(row?.Id);
      rows.push(row);
    }
    const cursor = page.exceptionNextId;
    if (!cursor) {
      if (first.stemTotal != null && rows.length !== first.stemTotal) incomplete();
      return { ...first, recentStems: rows, exceptionNextId: null };
    }
    if (!Number.isSafeInteger(first.stemTotal) || rows.length >= first.stemTotal ||
        !salesforceId.test(cursor) || cursor !== page.recentStems.at(-1)?.Id) incomplete();
    page = (await invoke('salesforceDashboardFiltered', { ...payload, exceptionAfterId: cursor }, { cache: false })).data;
  }
  return null;
}
