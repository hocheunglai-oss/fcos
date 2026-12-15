export function formatReleaseLabel(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hong_Kong', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('day')} ${part('month')} ${part('year')} · ${part('hour')}:${part('minute')} HKT`;
}

export function formatFcosUpdateSourceVersion(version, legacyDate) {
  const published = /^release:(.+):dpl_[A-Za-z0-9]+$/.exec(version || '');
  const label = published && formatReleaseLabel(published[1]);
  return label || [version ? `Version ${version}` : '', legacyDate].filter(Boolean).join(' · ');
}

export function matchesEmbeddedBuild(build, receipt) {
  return Boolean(build?.buildId && build?.commit && build?.sourceDigest && build.buildId === receipt?.buildId && build.commit === receipt?.commit && build.sourceDigest === receipt?.sourceDigest);
}

export function updateReleaseLabel(latest, release) {
  return release?.environment === 'production' && matchesEmbeddedBuild(release.build, latest)
    ? formatReleaseLabel(release.releasedAt)
    : null;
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
  if (archived.some(entry => entry.commit === receipt.commit && entry.buildId === receipt.buildId)) return archived;
  return [
    { ...receipt.releaseNotes, commit: receipt.commit, buildId: receipt.buildId, releasedAt: release.releasedAt },
    ...archived,
  ];
}

export function mergePublishedAuditEntries(release, receipt, archived, history) {
  const candidates = [...(Array.isArray(history) ? history : []), ...datedAuditEntries(release, receipt, archived)];
  const builds = new Set();
  return candidates.filter(entry => entry && formatReleaseLabel(entry.releasedAt)
    && typeof entry.commit === 'string' && typeof entry.title === 'string'
    && Array.isArray(entry.changes) && entry.changes.length).sort((a, b) =>
    Date.parse(b.releasedAt) - Date.parse(a.releasedAt) || a.commit.localeCompare(b.commit)).filter(entry => {
    const key = entry.commit + ':' + entry.buildId;
    if (builds.has(key)) return false;
    builds.add(key);
    return true;
  });
}
