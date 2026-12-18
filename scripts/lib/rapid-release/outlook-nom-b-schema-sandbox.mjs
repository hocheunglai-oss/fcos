import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { runReviewedSalesforceRelease } from '../salesforce-reviewed-release.mjs';
import { verifyNomBSchemaSandboxPlan } from './outlook-nom-b-schema-sandbox-plan.mjs';

const allowedStages = ['devee', 'qat'];
const sandboxOperations = new Set(['bootstrap', 'validation', 'deployment', 'inventory-checkpoint']);
const sha256 = /^[0-9a-f]{64}$/u;
const refused = () => new Error('NOM_B_SCHEMA_SANDBOX_BOUNDARY_REFUSED');

/** Bind the existing reviewed promotion engine to sandbox-only credentials and
 * native ownership. The protected caller must supply independent package proofs,
 * a durable journal, rollback-capable credentials and a verified mirror adapter. */
export async function runNomBSchemaSandbox({
  admission, reviewed, expected, journal, provider, ownership, externalJournal,
  assertUnchanged, reconcile = {}, now,
}) {
  const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
  const environments = allowedStages.map(stage => policy.environments.find(environment => environment.key === stage));
  const exactTarget = environment => environments.some(target => target.key === environment?.key
    && target.orgId === environment?.orgId && target.alias === environment?.alias && environment?.isSandbox === true);
  const sandboxTarget = environment => {
    if (!exactTarget(environment)) throw refused();
  };
  if (!sha256.test(expected?.convertedBootstrapSha256 || '') || typeof ownership?.assert !== 'function'
    || typeof externalJournal?.checkpoint !== 'function' || typeof externalJournal?.readCheckpoints !== 'function'
    || typeof assertUnchanged !== 'function' || Object.keys(reconcile).some(key => !/^(devee|qat)\.(bootstrap|validation|deployment)$/u.test(key))) {
    throw refused();
  }
  if (!journal?.state?.stages || Object.values(journal.state.stages.production || {}).some(Boolean)) throw refused();
  for (const environment of environments) {
    verifyNomBSchemaSandboxPlan({ admission, reviewed, expected, target: environment,
      actualPackageSha256: expected.convertedPackageSha256 });
  }

  async function prepare(environment, method, digest) {
    sandboxTarget(environment);
    const prepared = await provider[method](environment, reviewed);
    if (!prepared || typeof prepared.submit !== 'function' || typeof prepared.cleanup !== 'function'
      || prepared.packageSha256 !== digest) {
      await prepared?.cleanup?.();
      throw refused();
    }
    return prepared;
  }

  // Recheck both conversions before any write. The engine validates their
  // bytes again at each immutable package submission boundary.
  for (const [method, hash] of [['prepareBootstrap', expected.convertedBootstrapSha256],
    ['prepareValidation', expected.convertedPackageSha256]]) {
    const prepared = await prepare(environments[0], method, hash);
    await prepared.cleanup();
  }

  function checkpointAllowed({ fingerprint, stage, operation }) {
    if (fingerprint !== reviewed.fingerprint) return false;
    if (stage === 'shared_mirror') return operation === 'publication';
    return allowedStages.includes(stage) && sandboxOperations.has(operation);
  }

  const scopedProvider = {
    verifyIdentity: (environment, ...args) => { sandboxTarget(environment); return provider.verifyIdentity(environment, ...args); },
    verifyInventory: (environment, ...args) => { sandboxTarget(environment); return provider.verifyInventory(environment, ...args); },
    report: (environment, ...args) => { sandboxTarget(environment); return provider.report(environment, ...args); },
    deploy: (environment, ...args) => { sandboxTarget(environment); return provider.deploy(environment, ...args); },
    prepareBootstrap: environment => prepare(environment, 'prepareBootstrap', expected.convertedBootstrapSha256),
    prepareValidation: environment => prepare(environment, 'prepareValidation', expected.convertedPackageSha256),
    mirror: (...args) => provider.mirror(...args),
    ...(typeof provider.readPendingMirror === 'function' && {
      readPendingMirror: (...args) => provider.readPendingMirror(...args),
    }),
    ...(typeof provider.reconcile === 'function' && {
      reconcile: (environment, ...args) => { sandboxTarget(environment); return provider.reconcile(environment, ...args); },
    }),
  };
  const result = await runReviewedSalesforceRelease({
    plan: reviewed, mode: 'prepare', policy: { ...policy, environments }, journal, reconcile, now, assertUnchanged,
    provider: scopedProvider,
    ownership: {
      assert(request) {
        sandboxTarget({ ...environments.find(item => item.key === request.stage), orgId: request.orgId });
        const allowed = request.operation === 'shared-publication' ? request.stage === 'devee'
          : ['bootstrap', 'validation', 'deployment'].includes(request.operation);
        if (!allowed || request.fingerprint !== reviewed.fingerprint) throw refused();
        return ownership.assert(request);
      },
    },
    externalJournal: {
      checkpoint(entry) {
        if (!checkpointAllowed(entry)) {
          // The general engine writes a local restoration marker on errors.
          // No Production records are written to the protected sandbox journal.
          throw refused();
        }
        return externalJournal.checkpoint(entry);
      },
      async readCheckpoints() {
        const entries = await externalJournal.readCheckpoints();
        if (!Array.isArray(entries) || !entries.every(checkpointAllowed)) throw refused();
        return entries;
      },
    },
  });
  if (result.mode !== 'applied' || result.fingerprint !== reviewed.fingerprint) throw refused();
  return { ...result, mode: 'sandbox-complete', productionTouched: false };
}
