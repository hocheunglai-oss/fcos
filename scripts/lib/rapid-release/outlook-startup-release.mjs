import { digest, requireCondition, targets } from './contract.mjs';
import { canonicalFcosE2eCandidateUrl } from '../../verify-e2e-candidate.mjs';

const candidateSha = 'e910e06374c4b40b2ed3b2202ad7791c0c4c9bf5';
const pilotSha = '8013487546e9eeed0b72497ad71ddb74d22866cf';
const pilotReceipt = 8717815809;
const pilotDeployment = 'dpl_2kaYf6Yet8KFuUwmZV73PY8Ec5oA';
const pilotArtifact = 'eeb27195ed80ffe2ca10386bc7d060b09909e855e908a5fb5897073c8e7e1d9c';
const protectedPreview = 'https://fcos-af0lyscxt-hocheunglai-6535s-projects.vercel.app';
const refusal = 'OUTLOOK_STARTUP_RELEASE_EVIDENCE_INVALID';
const pages = ['nom-b-startup.html', 'nom-b-startup-review.html'];
// Bytes from the hosted package that passed both signed Office.js review flows.
const assetDigests = Object.freeze({
  'assets/HostedNomBReview-BL843WsS.js': '0be3cc7dae782a72118ba03cefd6b2b1008f6b7235d5f83ef03edb448a182f7b',
  'assets/PdfPreview-D3VIQt3u.js': '9d1fb51145bdace3038181b6b43c85586bd7569ea193d6232f3dbae245587057',
  'assets/html2canvas.esm-B0tyYwQk.js': 'c2bd1bddd0796f58fde6e213c061b2721256d46366bcee00c8530819e5fbc573',
  'assets/index.es-BbOrjSbH.js': '852993f1b78cc0b8b12b497fd18977977fe3c1e9bee2ec88c0b9223b30499d71',
  'assets/jspdf.es.min-DewOG4Gh.js': 'cfc2eea57bb175876779a374759581c85b3a6d5c8644b38fc9c94811e74df606',
  'assets/mailboxToken-BKxm8Ybs.js': '1efaf1957301a215769681bbe5f5e482f77a77437b05107e7d7016434e1625f9',
  'assets/nom-b-startup-B8eWl6y0.js': '5a0159125f91fae2ba697660f379ae64e3a8b001484874fc59002d4158bcf59d',
  'assets/nom-b-startup-review-DBTiS-uL.js': 'c106db674f59d770309185796167d21138054cb869b32fb47a970338e804c6e3',
  'assets/outlook-C03xbmTy.css': '8790150b115782dc3b8e8e36e94217369ad94ef4e79af70bcc68de885efcec06',
  'assets/outlook-CQlYV7ZD.js': '9f0ec3f7b01ef634efbd6b593586f09b7cc78d0a3ccd08c9d6a8acd65cc8cc05',
  'assets/pdf.worker.min-Dswkl-cV.mjs': '8ab0e5e30031b4a06ecfddd5ae9562f0227f830ee7ec9ed1a968b134243d2386',
  'assets/purify.es-C5sFdLyp.js': 'd371125c58c1bea6ce0c000bec440f5ec0e2a20595df9a596c6884a2daa69f65',
  'nom-b-startup-review.html': '440bee40623b98d7f1fd16d2eb4abe3793882abf1a549e7ab9e767da1fa34625',
  'nom-b-startup.html': 'b4db5f64109164d57a63595cc69dd2db905635d77186606e4c1e97806d9c41e0',
});

export const requiresOutlookStartupProof = manifest => manifest?.candidate?.sha === candidateSha;

export function assertOutlookStartupArtifact(inventory, manifest) {
  if (!requiresOutlookStartupProof(manifest)) return;
  const byPath = new Map(inventory.map(({ path, digest }) => [path, digest]));
  requireCondition(Object.entries(assetDigests).every(([name, hash]) =>
    byPath.get('static/outlook/' + name) === hash), refusal);
}

export async function readOutlookStartupPilotEvidence(github, manifest) {
  if (!requiresOutlookStartupProof(manifest)) return;
  const { repository, account } = targets();
  const deployment = await github.read(`/repos/${repository}/deployments/${pilotReceipt}`);
  const evidence = deployment?.payload;
  const review = evidence?.hostedNativeReview;
  const passed = flow => flow?.previewPages === 1 && flow.reviewReached === true && flow.filingDisabled === true;
  requireCondition(deployment?.id === pilotReceipt && deployment.sha === pilotSha
    && deployment.creator?.login === account && deployment.creator.id === 265701760
    && deployment.environment === 'fcos-outlook-startup-staging-journal-v1'
    && evidence?.kind === 'isolated-outlook-startup-pilot-result/v1' && evidence.intentId === 8717694907
    && evidence.commit === pilotSha && evidence.deploymentId === pilotDeployment && evidence.artifactDigest === pilotArtifact
    && review?.signedMailboxVerifiedSeparately === true && passed(review.emailBody) && passed(review.pdfAttachment)
    && evidence.cleanup?.temporaryEntraAppDisabled === true && evidence.cleanup.temporaryAddinsAbsentAfterRefresh === true
    && evidence.originalPreviewAnonymousStatus === 302 && evidence.productionFilingStatus === 503, refusal);
}

function signInRequired(response, origin) {
  const to = URL.parse(response.headers.get('location') || '', origin);
  return [401, 403].includes(response.status) || [302, 303, 307, 308].includes(response.status)
    && to?.origin === 'https://vercel.com' && ['/login', '/sso-api'].includes(to.pathname);
}

export async function verifyOutlookStartupDelivery({ manifest, origin, fetchImpl = fetch, bypass, live = false }) {
  if (!requiresOutlookStartupProof(manifest)) return;
  requireCondition(live ? origin === targets().origin : canonicalFcosE2eCandidateUrl(origin) === origin
    && origin !== protectedPreview && /^[a-zA-Z0-9]{32}$/.test(bypass || ''), refusal);
  const get = (url, secret) => fetchImpl(url, {
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    ...(secret ? { headers: { 'x-vercel-protection-bypass': secret } } : {}),
  });
  const original = await get(protectedPreview + '/outlook/nom-b.html');
  requireCondition(signInRequired(original, protectedPreview), refusal);
  if (!live) {
    const anonymous = await get(origin + '/outlook/' + pages[0]);
    requireCondition(signInRequired(anonymous, origin), refusal);
  }
  const [filing, startup, preview, ...documents] = await Promise.all([
    get(origin + '/api/outlook/nomination-filing', bypass),
    get(origin + '/api/outlook/nom-b-startup-identity', bypass),
    get(origin + '/api/outlook/nom-b-preview-identity', bypass),
    ...pages.map(page => get(origin + '/outlook/' + page, bypass)),
  ]);
  requireCondition(filing.status === 503 && (await filing.json()).code === 'NOMINATION_FILING_NOT_ACTIVATED'
    && startup.status === 404 && preview.status === 404, refusal);
  for (const [index, response] of documents.entries()) {
    const csp = response.headers.get('content-security-policy') || '';
    requireCondition(response.status === 200 && response.headers.get('content-type')?.startsWith('text/html')
      && response.headers.get('cache-control')?.split(',').some(value => value.trim() === 'no-store')
      && response.headers.get('referrer-policy') === 'no-referrer'
      && response.headers.get('x-content-type-options') === 'nosniff'
      && csp.split(';').some(rule => rule.trim() === 'frame-ancestors https://outlook.cloud.microsoft https://outlook.office.com https://outlook.office365.com')
      && digest(Buffer.from(await response.arrayBuffer())) === assetDigests[pages[index]], refusal);
  }
  return { pilotReceipt, pagesVerified: pages.length, filingDisabled: true, identityDisabled: true, originalPreviewProtected: true };
}

export function assertOutlookStartupSmoke(proof, manifest) {
  if (!requiresOutlookStartupProof(manifest)) return;
  const outcome = proof?.outlookStartup;
  requireCondition(outcome?.pilotReceipt === pilotReceipt && outcome.pagesVerified === pages.length
    && outcome.filingDisabled === true && outcome.identityDisabled === true && outcome.originalPreviewProtected === true, refusal);
}
