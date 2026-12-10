import { isDigest, requireCondition as check } from './contract.mjs';
import { applyExactReviewedMetadata, sameReviewedComponents } from './exact-reviewed-metadata-operations.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { components } from './proforma-pdf-promotion-source.mjs';

const expected = components.map(item => item.id);

export async function prepareProformaPdfProduction({
  journal, provider, environment, plan, fingerprint, assertOwner, readInventory, qatReceipt, beforeDigest, now = () => new Date(),
}) {
  check(environment.key === 'production' && environment.isSandbox === false
    && environment.orgId === fcosSalesforceEnvironment('production').orgId
    && environment.username === fcosSalesforceEnvironment('production').username
    && sameReviewedComponents(plan?.manifest, expected)
    && expected.length === 14 && isDigest(fingerprint) && isDigest(beforeDigest)
    && isDigest(qatReceipt?.packageSha256) && isDigest(qatReceipt?.installedDigest), 'PROFORMA_PDF_NON_PRODUCTION_OPERATION_REFUSED');
  return applyExactReviewedMetadata({ journal, provider, environment, plan, fingerprint, assertOwner, readInventory,
    beforeDigest, afterDigest: qatReceipt.installedDigest, packageSha256: qatReceipt.packageSha256, expected, now });
}
