import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { isBuyerAssignment } from '../salesforce-invoice-app-placement.mjs';

// The manifest commits to all three packages. Each validation and native
// receipt must match the single package for its own environment.
export const buyerFingerprint = 'e644bbce0e0aec3c0ff38a92cadd6090353388c7488e96e046ec5dc9afd49f32';
export const buyerPackages = Object.freeze({
  "devee": "f3054803fb536be41a3487c27c591d0688ee908129ca49dc6b50c40a5938764c",
  "qat": "bc25fc1de3895a048c228cf3a016c2b4f3dae4895becc2761ac8401718958e51",
  "production": "0a196eb34b5b3941b9b2e7212aaf82614438a593599dc54062c02caa1ab0a396"
});

export function stagePackage(scope, stage) {
  if (scope.reviewedFingerprint !== buyerFingerprint) return scope.convertedPackageSha256;
  check(Object.hasOwn(buyerPackages, stage) && scope.convertedPackageSha256 === digest(buyerPackages),
    'BUYER_INVOICE_PACKAGES_CHANGED');
  return buyerPackages[stage];
}

export function stageMembers(plan, stage) {
  if (!isBuyerAssignment(plan)) return plan.manifest;
  const app = plan.invoiceAppPlacement[stage]?.app;
  check(app && plan.fingerprint === buyerFingerprint, 'BUYER_INVOICE_APP_CHANGED');
  return [...plan.manifest, 'CustomApplication:' + app];
}

export async function checkBuyerApp(provider, environment, plan, installed) {
  if (!isBuyerAssignment(plan)) return;
  const phase = installed ? 'after' : 'before';
  const app = await provider.verifyInvoiceAppPlacement(environment, plan, phase);
  check(app.orgId === environment.orgId && app.phase === phase && isDigest(app.evidenceSha256),
    'BUYER_INVOICE_READBACK_CHANGED');
}

export function prepareBuyerPackages(provider, plan, scope) {
  const prepared = new Map();
  const cleanup = () => { for (const item of prepared.values()) item.cleanup(); };
  try {
    for (const stage of scope.phase === 'sandbox' ? ['devee', 'qat'] : ['production']) {
      const target = fcosSalesforceEnvironment(stage);
      const item = provider.prepareValidation(target, plan);
      prepared.set(stage, item);
      check(item.packageSha256 === stagePackage(scope, stage), 'BUYER_INVOICE_CONVERSION_CHANGED');
    }
    return { cleanup, forTarget(target, reviewed) {
      const item = prepared.get(target.key);
      check(item && reviewed === plan && target.orgId === fcosSalesforceEnvironment(target.key).orgId,
        'BUYER_INVOICE_TARGET_CHANGED');
      return { packageSha256: item.packageSha256, submit: () => item.submit() };
    } };
  } catch (error) {
    cleanup();
    throw error;
  }
}
