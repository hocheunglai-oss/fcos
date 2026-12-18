export function positionDraft(reference, clauseId) {
  const clause = reference?.clauses?.find((item) => item.id === clauseId);
  if (reference?.kind !== 'bimco' || !clause) return null;
  const approved = reference.positions?.findLast((item) => item.clauseId === clauseId);
  const proposal = clause.assessment;
  return {
    key: JSON.stringify([reference.id, clauseId, approved?.id ?? proposal ?? null]),
    approved: Boolean(approved),
    values: {
      wording: approved?.wording ?? proposal?.preferred ?? proposal?.wording ?? '',
      minimum: approved?.minimum ?? proposal?.minimum ?? '',
      fallback: approved?.fallback ?? proposal?.fallback ?? '',
    },
  };
}
