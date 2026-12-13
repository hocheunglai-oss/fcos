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

// A checkpoint proves how far discovery got, not continuous or timely delivery.
export function weeklyReminderSummary(snapshot) {
  const through = snapshot?.remindersScanThrough;
  const iso = typeof through === 'string' ? through.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00') : '';
  const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? Date.parse(iso) : NaN;
  const cutoff = Date.parse(`${snapshot?.week}T00:00:00+08:00`);
  const known = Number.isFinite(stamp) && Number.isFinite(cutoff);
  const incomplete = !known || stamp < cutoff || snapshot.remindersCoverageIncomplete === true;
  const date = known && new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(stamp);
  const status = !known ? 'Reminder coverage is incomplete. Scan date unavailable.'
    : incomplete ? `Reminder scans did not cover the full reporting period. Last scan through ${date} HKT.`
    : `Scanned through ${date} HKT. This does not verify that every scheduled scan ran.`;
  return { incomplete, text: status + ' Counts include confirmed sends only.' };
}
