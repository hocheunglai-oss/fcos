export function formatReleaseLabel(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hong_Kong', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('day')} ${part('month')} ${part('year')} · ${part('hour')}:${part('minute')} HKT`;
}

export function matchesEmbeddedBuild(build, receipt) {
  return Boolean(build?.buildId && build?.commit && build?.sourceDigest && build.buildId === receipt?.buildId && build.commit === receipt?.commit && build.sourceDigest === receipt?.sourceDigest);
}

export function describeRelease(release, { development = false } = {}) {
  if (release?.environment === 'staging') return 'Protected staging';
  if (release?.environment === 'local' || development) return 'Local build';
  if (release?.environment !== 'production') return null;
  return formatReleaseLabel(release.releasedAt) || (release.pending ? 'Release verification pending' : null);
}

export function datedAuditEntries(release, receipt, archived) {
  if (release?.environment !== 'production' || !matchesEmbeddedBuild(release.build, receipt)
    || !formatReleaseLabel(release.releasedAt) || !receipt.releaseNotes) return archived;
  if (archived.some(entry => entry.commit === receipt.commit)) return archived;
  return [
    { ...receipt.releaseNotes, commit: receipt.commit, releasedAt: release.releasedAt },
    ...archived,
  ];
}
