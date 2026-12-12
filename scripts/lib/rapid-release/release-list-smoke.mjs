import { requireCondition } from './contract.mjs';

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

export async function verifyReleaseListDesktop({ page, origin }) {
  const endpoint = origin + releaseListReadPath;
  const [response] = await Promise.all([
    page.waitForResponse(value => value.url() === endpoint && value.request().method() === 'POST'
      && value.request().headers()['x-fcos-function-name'] === 'releaseList', { timeout:30000 }),
    page.goto(origin + releaseListDesktopRoute, { waitUntil:'domcontentloaded', timeout:30000 }),
  ]);
  requireCondition(response.status() === 200 && await response.finished() === null
    && new URL(page.url()).origin === origin, 'SMOKE_RELEASE_LIST_READ_FAILED');
  const evidence = verifyReleaseListHeldSeed(await response.json());
  await page.getByRole('heading',{name:'Release List',exact:true}).waitFor({state:'visible',timeout:30000});
  await page.getByRole('heading',{name:'Salesforce Invoices tab Deprecated change',exact:true}).waitFor({state:'visible',timeout:30000});
  return { ...evidence, desktopVerified:true };
}
