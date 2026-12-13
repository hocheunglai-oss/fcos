import { digest, requireCondition } from './contract.mjs';

export const releaseListDesktopRoute = '/settings?section=release-list';
export const releaseListReadPath = '/api/release-list';
const heldEntryId = '1fd2548c-8936-4e44-bbb8-c323b85ea5e8';

export function verifyReleaseListHeldSeed(value) {
  const report = value?.data ?? value;
  const matches = Array.isArray(report?.entries) ? report.entries.filter(entry => entry?.id === heldEntryId) : [];
  const entry = matches[0];
  const target = entry?.targets?.[0];
  requireCondition(matches.length === 1 && report.canManage === true && entry.title === 'Salesforce Invoices tab Deprecated change'
    && entry.description === 'Production on hold.' && entry.targets.length === 1
    && target.target === 'salesforce' && target.revision === null
    && target.status === 'pending_verification' && target.canAccept === false
    && target.acceptance === null && target.evidenceFingerprint === null && target.evidence?.length === 0,
  'SMOKE_RELEASE_LIST_HOLD_UNVERIFIED');
  return { administratorReadVerified:true, seedHoldVerified:true };
}

export function verifyReleasedInvoiceEvidence(value) {
  const report = value?.data ?? value;
  const matches = Array.isArray(report?.entries) ? report.entries.filter(entry => entry?.id === heldEntryId) : [];
  const entry = matches[0], target = entry?.targets?.[0];
  requireCondition(matches.length === 1 && report.canManage === true && entry.title === 'Salesforce Invoices tab Deprecated change'
    && entry.targets.length === 1 && target?.target === 'salesforce' && target.status === 'released'
    && target.revision === '2bb231fe9f95678ab67d046e2a43b53f0778cd97a653098b4f14c4cf02a3e13d'
    && target.releaseId === 'deprecated-invoice-status-recovery-dec11-after-trial'
    && target.journalSha === '8bd43d0b16564d3578cf0948d40bbca24bc6df65'
    && target.canAccept === false && target.acceptance === null
    && target.evidenceFingerprint === '4abada5b889241fb2dd7aac42d7519dc9283e8fcac918569ebaefeb4ae4e24b2'
    && Array.isArray(target.evidence) && target.evidence.length === 6
    && digest(target.evidence) === 'bb0ac5f50375a8927882c313df92b02f42249883a065bd94ac14fbc895acdba0',
  'SMOKE_RELEASE_LIST_RELEASED_EVIDENCE_UNVERIFIED');
  return { administratorReadVerified:true, releasedEvidenceVerified:true };
}

export async function verifyReleaseListDesktop({ page, origin, releasedInvoices = false }) {
  const endpoint = origin + releaseListReadPath;
  const [response] = await Promise.all([
    page.waitForResponse(value => value.url() === endpoint && value.request().method() === 'POST'
      && value.request().headers()['x-fcos-function-name'] === 'releaseList', { timeout:30000 }),
    page.goto(origin + releaseListDesktopRoute, { waitUntil:'domcontentloaded', timeout:30000 }),
  ]);
  requireCondition(response.status() === 200 && await response.finished() === null
    && new URL(page.url()).origin === origin, 'SMOKE_RELEASE_LIST_READ_FAILED');
  const evidence = (releasedInvoices ? verifyReleasedInvoiceEvidence : verifyReleaseListHeldSeed)(await response.json());
  await page.getByRole('heading',{name:'Release List',exact:true}).waitFor({state:'visible',timeout:30000});
  await page.getByRole('heading',{name:'Salesforce Invoices tab Deprecated change',exact:true}).waitFor({state:'visible',timeout:30000});
  return { ...evidence, desktopVerified:true };
}
