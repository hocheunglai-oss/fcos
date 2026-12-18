export const tiers = ['All', 'Critical', 'High', 'Supporting', 'Conditional'];

// Rank by stable source IDs. Never carry a customer's decisions across versions or editions.
export function positionPriority(manager, reference, agreement, version) {
  const plan = reference?.reviewOrder;
  if (!manager || reference?.kind !== 'bimco' || !plan || !agreement?.id || !version?.id ||
      plan.agreementId !== agreement.id || plan.versionId !== version.id ||
      !version.sha256 || plan.versionHash !== version.sha256 || !reference.sha256 ||
      plan.referenceHash !== reference.sha256 || plan.referenceId !== reference.id ||
      !Array.isArray(plan.groups) || !reference.clauses?.length) return null;
  const byId = new Map(reference.clauses.map(c => [c.id, c]));
  const published = new Set(reference.positions?.map(p => p.clauseId));
  const rows = [];
  let last = 1;
  for (const group of plan.groups) {
    if (!Number.isInteger(group?.tier) || group.tier < last || group.tier >= tiers.length ||
        !Array.isArray(group.ids) || !group.ids.length ||
        ![group.title, group.refs, group.note].every(s => typeof s === 'string' && s.trim())) return null;
    last = group.tier;
    for (const id of group.ids) {
      const clause = byId.get(id);
      if (!clause) return null;
      byId.delete(id);
      rows.push({ clause, group, rank: rows.length + 1, approved: published.has(id) });
    }
  }
  return byId.size || rows.length !== reference.clauses.length || rows[0]?.group.tier !== 1 ? null : rows;
}
