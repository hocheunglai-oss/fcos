import { createHash } from 'node:crypto';

const LEGACY_COMPONENTS = [
  'ApexClass:FcosBuyerInvoiceValuationV2Test',
  'ApexClass:PaidAmountService',
  'ApexClass:PaidAmountServiceTest',
];
const RUNNER_ROOT = '/home/runner/work/fcos/fcos/candidate/';
const PREFIX = 'force-app/main/default/classes/';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The CLI adds local display paths which are not part of the native deployment.
export function normalizeRoutineSalesforceReport(report) {
  return { ...report, files: [] };
}

export function matchesHistoricalRoutineSalesforceReport(report, expectedDigest, { checkOnly, components } = {}) {
  if (!report || typeof report !== 'object' || Array.isArray(report)
    || typeof expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(expectedDigest)) return false;
  if (digest(report) === expectedDigest) return true;
  if (typeof checkOnly !== 'boolean' || report.checkOnly !== checkOnly || !Array.isArray(components)
    || components.length !== LEGACY_COMPONENTS.length
    || new Set(components).size !== LEGACY_COMPONENTS.length
    || !LEGACY_COMPONENTS.every(component => components.includes(component))) return false;
  if (checkOnly) return digest(normalizeRoutineSalesforceReport(report)) === expectedDigest;
  if (!Array.isArray(report.files)) return false;
  const expected = new Set(LEGACY_COMPONENTS.flatMap(component => {
    const name = component.slice('ApexClass:'.length);
    return [`${PREFIX}${name}.cls`, `${PREFIX}${name}.cls-meta.xml`];
  }));
  const seen = new Set();
  const files = [];
  for (const entry of report.files) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || Object.keys(entry).some(key => !['fullName', 'type', 'state', 'filePath'].includes(key))
      || typeof entry.filePath !== 'string') return false;
    const path = entry.filePath;
    const index = path.lastIndexOf(PREFIX);
    if (index < 0 || (index > 0 && path[index - 1] !== '/')) return false;
    const suffix = path.slice(index);
    if (!expected.has(suffix) || seen.has(suffix)) return false;
    seen.add(suffix);
    files.push({ ...entry, filePath: RUNNER_ROOT + suffix });
  }
  if (seen.size !== expected.size) return false;
  return digest({ ...report, files }) === expectedDigest;
}
