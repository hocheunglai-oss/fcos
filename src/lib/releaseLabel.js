export function formatReleaseLabel(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hong_Kong', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('day')} ${part('month')} ${part('year')} · ${part('hour')}:${part('minute')} HKT`;
}

export function matchesEmbeddedBuild(build, receipt) {
  return Boolean(build?.buildId && build?.commit && build?.sourceDigest && build.buildId === receipt?.buildId && build.commit === receipt?.commit && build.sourceDigest === receipt?.sourceDigest);
}
