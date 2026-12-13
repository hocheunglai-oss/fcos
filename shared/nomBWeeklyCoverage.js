// The prior snapshot format combines all unverified evidence, including other
// weeks. Never infer an on-time denominator from that historical count.
export function weeklyScoringSummary(snapshot) {
  const coverage = snapshot?.scoringCoverage;
  if (!coverage) return null;
  const scored = snapshot.totals?.due;
  const { missingTime, missingOwner, missingBoth, outsidePeriod } = coverage;
  if (![scored, missingTime, missingOwner, missingBoth, outsidePeriod].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const excluded = missingTime + missingOwner + missingBoth;
  if (excluded + outsidePeriod !== snapshot.unverified) return null;
  const total = scored + excluded;
  const headline = total
    ? `Scored ${scored} of ${total} ${total === 1 ? 'case' : 'cases'} due this week.`
    : 'No cases were due this week.';
  const reasons = [
    missingTime && `Missing filing time only: ${missingTime}`,
    missingOwner && `Missing deadline owner only: ${missingOwner}`,
    missingBoth && `Both missing: ${missingBoth}`,
  ].filter(Boolean).join(' · ');
  const detail = [
    reasons && `${excluded} ${excluded === 1 ? 'case was' : 'cases were'} excluded from the on-time rate. ${reasons}.`,
    outsidePeriod && `Outside this week’s due dates, ${outsidePeriod} ${outsidePeriod === 1 ? 'case has' : 'cases have'} a document without a verified filing time.`,
  ].filter(Boolean).join(' ');
  return { headline, detail, excluded };
}
