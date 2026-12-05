import { salesforcePromotionHash as hash } from '../salesforce-promotion-journal.mjs';
import { projectedNativeInventoryHash } from '../salesforce-reviewed-release.mjs';
import { requireCondition } from './contract.mjs';
import { stemProductionOriginal } from './stem-production-resumption.mjs';

const profile = 'profiles/Sales Support.profile-meta.xml';
const previous = { sha256: '4da0e369c93d9962668a2c4be49f96cb31a4d54b23e2afcb9e21b3a04b1df8bc', size: 163696 };
const observed = { sha256: 'd65d2601e905de9d2772c1bd2b1570687f628fa2fca17deea9dd70e5dda4efaa', size: 163806 };
const inventoryHashes = {
  baseline: '818a37bfd0d21dfc2546b103d7872abf28ed0543095e61c8f8d03ae3d3fc683b',
  bootstrap: '9e74db798d76633b524bc97f6734b78b759eb28cd4e3aefacab28c5b7534d383',
  final: 'e3e894788fe7942a603dfb4b4e5e7c78f702db37b04c6f97b5a7489f1292f62d',
};
export const stemProductionCurrentInventoryHash = '7a7b15dd926969d19d06e286a623191ad5f846737c280cc5538a8e5036f3f8dc';

// The observed Production profile contains one additional CanAccessCE
// permission. The release contains no profile or permission-set writes.
// Verify the full current inventory at every checkpoint and retain that
// permission byte for byte. No profile entry is discarded from readback.
export function stemProductionReadbackPlan(plan) {
  requireCondition(plan?.fingerprint === stemProductionOriginal.salesforceFingerprint
    && plan.binding.sourceTreeHash === stemProductionOriginal.sourceTreeHash
    && plan.binding.permissionSets.length === 0 && plan.review.components.length > 0
    && plan.review.components.every(({ id }) => /^(CustomField|ApexClass|LightningComponentBundle):/u.test(id)),
  'STEM_PRODUCTION_PROFILE_BASELINE_SCOPE_CHANGED');

  const manifests = { ...plan.review.inventoryManifests };
  const production = { ...plan.nativeInventories.production };
  for (const [phase, originalHash] of Object.entries(inventoryHashes)) {
    const inventory = production[phase];
    const inventoryHash = inventory?.projectedNativeInventory
      ? files => projectedNativeInventoryHash(files, inventory.projectionPaths) : hash;
    requireCondition(inventory?.inventoryHash === originalHash
      && inventoryHash(inventory.files) === originalHash
      && hash(inventory.files[profile]) === hash(previous)
      && !inventory.projectionPaths?.includes(profile) && manifests[originalHash]?.path,
    'STEM_PRODUCTION_PROFILE_BASELINE_SCOPE_CHANGED');
    const files = { ...inventory.files, [profile]: observed };
    const currentHash = inventoryHash(files);
    if (phase === 'baseline') requireCondition(currentHash === stemProductionCurrentInventoryHash,
      'STEM_PRODUCTION_PROFILE_BASELINE_SCOPE_CHANGED');
    requireCondition(!Object.hasOwn(manifests, currentHash), 'STEM_PRODUCTION_PROFILE_BASELINE_SCOPE_CHANGED');
    manifests[currentHash] = manifests[originalHash];
    production[phase] = { ...inventory, files, inventoryHash: currentHash };
  }
  return { ...plan, review: { ...plan.review, inventoryManifests: manifests },
    nativeInventories: { ...plan.nativeInventories, production } };
}
