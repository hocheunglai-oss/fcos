import { readArmedOutlookDeveePilotScope } from './outlook-devee-pilot-enrollment.mjs';
import { createOutlookDeveeBrowserOwner } from './outlook-devee-pilot-owner.mjs';
import { outlookDeveeFixtureJournalId } from './outlook-devee-pilot-lifecycle.mjs';
import { DeploymentJournal } from './journal.mjs';
import { digest, requireCondition as check } from './contract.mjs';
import { createOutlookDeveeTransactionProvider, outlookDeveeTransactionPlan, runOutlookDeveeTransaction } from './outlook-devee-pilot-transaction.mjs';

const path = '/outlook-pilot-api/fixture';
const exactKeys = (value, keys) => value && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const declined = () => Response.json({ error: 'The private DEVEE fixture request could not be verified.' },
  { status: 409, headers: { 'cache-control': 'no-store' } });

async function readBytes(request, limit) {
  check(request.body, 'OUTLOOK_DEVEE_REQUEST_REQUIRED');
  const reader = request.body.getReader();
  let length = 0;
  const chunks = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new Error('OUTLOOK_DEVEE_REQUEST_TOO_LARGE');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

// The private task pane sends the same reviewed Outlook snapshot digest it
// revalidates through Office.js immediately before submission.
export function createOutlookDeveeOfficeFixtureHandler({
  origin, mailbox, plan: input, officeItemId, verifyMailbox, transaction, now = Date.now,
}) {
  const plan = outlookDeveeTransactionPlan(input);
  const target = new URL(origin);
  check(target.protocol === 'https:' && target.origin === origin && target.port
    && ['localhost', '127.0.0.1'].includes(target.hostname)
    && input.hash === plan.hash && input.requestKey === plan.requestKey
    && /^[0-9a-f-]{36}$/.test(mailbox?.tenantId) && /^[0-9a-f-]{36}$/.test(mailbox?.objectId)
    && typeof officeItemId === 'string' && officeItemId.length > 0 && officeItemId.length <= 512
    && (plan.sourceKind !== 'body' || officeItemId === 'email-pdf'),
  'OUTLOOK_DEVEE_PRIVATE_HOST_INVALID');

  return async function handle(request) {
    try {
      const url = new URL(request.url);
      const authorization = /^Bearer ([A-Za-z0-9_.-]{1,16384})$/.exec(request.headers.get('authorization') || '');
      check(request.method === 'POST' && url.origin === origin && url.pathname === path && !url.search && !url.hash
        && request.headers.get('origin') === origin && request.headers.get('sec-fetch-site') === 'same-origin'
        && request.headers.get('content-type') === 'application/json' && authorization && now() < plan.expiresAt,
      'OUTLOOK_DEVEE_PRIVATE_REQUEST_REFUSED');
      const authenticate = async () => {
        const actor = await verifyMailbox(authorization[1]);
        check(actor?.tenantId === mailbox.tenantId && actor.objectId === mailbox.objectId
          && Number.isSafeInteger(actor.expiresAt) && actor.expiresAt > now(),
        'OUTLOOK_DEVEE_PRIVATE_MAILBOX_REFUSED');
      };
      await authenticate();
      const raw = await readBytes(request, 4 * Math.ceil(plan.fileSize / 3) + 4096);
      const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      const file = body?.reviewedFile;
      check(exactKeys(body, ['sourceKind', 'reviewedFile'])
        && exactKeys(file, ['id', 'sourceId', 'name', 'mime', 'base64'])
        && body.sourceKind === plan.sourceKind && file.id === officeItemId
        && file.sourceId === plan.sourceDigest && file.name === plan.fileName && file.mime === 'application/pdf'
        && typeof file.base64 === 'string' && file.base64.length === 4 * Math.ceil(plan.fileSize / 3),
      'OUTLOOK_DEVEE_PRIVATE_SOURCE_CHANGED');
      const bytes = Buffer.from(file.base64, 'base64');
      check(bytes.length === plan.fileSize && bytes.toString('base64') === file.base64 && digest(bytes) === plan.fileSha256,
        'OUTLOOK_DEVEE_PRIVATE_BYTES_CHANGED');
      const proof = await runOutlookDeveeTransaction({
        ...transaction, plan, now, readReviewedOfficeSource: async () => {
          await authenticate();
          return { sourceKind: plan.sourceKind, sourceDigest: plan.sourceDigest, file: { bytes, name: file.name, mime: file.mime } };
        },
      });
      return Response.json({ mode: 'devee-rollback-only', requestKey: plan.requestKey,
        sourceKind: plan.sourceKind, cleanupVerified: true, proofDigest: proof.payload.recordHash },
      { headers: { 'cache-control': 'no-store' } });
    } catch {
      return declined();
    }
  };
}

export function createProtectedOutlookDeveeOfficeFixture({
  env, cwd, github, fixturePlan, liveSha, fixtureReceiptId, caseReceiptId, plan, origin, mailbox, officeItemId,
  nativeEnrollmentProvider, independentAdmin, acquirePilotAccess, verifyMailbox,
}) {
  const scopeJournal = new DeploymentJournal({ github, releaseId: outlookDeveeFixtureJournalId(fixturePlan, fixtureReceiptId),
    manifestHash: fixturePlan.hash, actorIds: [41898282] });
  const journal = new DeploymentJournal({ github, releaseId: 'outlook-devee-transaction-' + plan.hash.slice(0, 24),
    manifestHash: plan.hash, actorIds: [265701760] });
  const withOwner = createOutlookDeveeBrowserOwner({ env, cwd, github, fixturePlan, scopeJournal, caseReceiptId, liveSha });
  return createOutlookDeveeOfficeFixtureHandler({ origin, mailbox, plan, officeItemId, verifyMailbox, transaction: {
    withOwner, journal, readEnrollment: () => readArmedOutlookDeveePilotScope({ plan, journal: scopeJournal, provider: nativeEnrollmentProvider }),
    provider: createOutlookDeveeTransactionProvider({ acquirePilotAccess }), reader: independentAdmin,
  } });
}
