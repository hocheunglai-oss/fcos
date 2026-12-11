import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expectedManifest, sourceInventory } from '../../sync-salesforce-shared-repository.mjs';
import { canonical, digest, requireCondition as check } from './contract.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { readLifecycleDesktopReceipt } from './proforma-lifecycle-desktop-receipt.mjs';
import { lifecycleNativeAfterDigest, lifecycleNativeBeforeDigest } from './proforma-lifecycle-inventory.mjs';
import { lifecycleCandidateSha, lifecycleConvertedPackageSha256, prepareProformaLifecycleSource } from './proforma-lifecycle-source.mjs';

const devee = Object.freeze({
  runId: 48618329948, receiptId: 8450596279, dispatcher: '48b63513b994427fddd3d489c0cee18db6ce2558',
  validation: '0AfHF000007OTcj0AG',
  quickDeploy: '0AfHF000007OTeL0AW',
});
const mirror = Object.freeze({
  pullRequest: 9, commit: '96de39d4ef0e3f47d6a947514c197526f35b032d',
  before: 'e2c79a4a2f6c6dd696c745be37ef7683798483c1066ac9e7b5021137f4c84dbb',
  after: '5d93519a0a818b1f681d25c8a7608492823ae9f54c5a849927ab0effe47b76dd',
  ownedFileCount: 1228, baselineDeveeJob: '0AfHF000007ORxV0AW',
});

export async function readLifecyclePromotionPrerequisite(github, desktopReceiptId) {
  const desktop = await readLifecycleDesktopReceipt({
    github, runId: devee.runId, receiptId: desktopReceiptId, deveeReceiptId: devee.receiptId, verifiedRevision: devee.dispatcher,
  });
  check(desktop.deploymentJob === devee.quickDeploy, 'PROFORMA_LIFECYCLE_DEVEE_DEPLOYMENT_CHANGED');
  return {
    application: liveSha, candidate: lifecycleCandidateSha, desktop, mirror, devee,
    packageSha256: lifecycleConvertedPackageSha256, beforeDigest: lifecycleNativeBeforeDigest, afterDigest: lifecycleNativeAfterDigest,
  };
}

// Materialize the complete owned source. A caller must verify the draft's live head
// and read the native desktop receipt before using any of these bytes for publication.
export function prepareLifecyclePromotionSource({ cwd, mirrorCheckout, directory }) {
  const git = (...args) => execFileSync('git', args, { cwd: mirrorCheckout,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_NO_REPLACE_OBJECTS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
  const recorded = JSON.parse(git('show', mirror.commit + ':.fcos-salesforce-mirror.json'));
  check(recorded.sourceTreeHash === mirror.before && recorded.files?.length === mirror.ownedFileCount,
    'PROFORMA_LIFECYCLE_MIRROR_BASELINE_CHANGED');
  const entries = new Set(git('ls-tree', '-rz', mirror.commit, '--', 'src/').toString().split('\0')
    .filter(row => /^100644 blob [a-f0-9]{40}\tsrc\//u.test(row)).map(row => row.split('\t')[1].slice(4)));
  const paths = recorded.files;
  check(new Set(paths).size === paths.length && paths.every(path => typeof path === 'string'
    && path.split('/').every(part => part && part !== '.' && part !== '..') && entries.has(path)),
  'PROFORMA_LIFECYCLE_MIRROR_OWNED_PATH_INVALID');
  mkdirSync(directory);
  const pre = join(directory, 'pre'), post = join(directory, 'post');
  const retained = join(directory, 'archive');
  mkdirSync(pre);
  mkdirSync(retained);
  const archive = git('archive', '--format=tar', mirror.commit, 'src');
  execFileSync('tar', ['-xf', '-', '-C', retained, ...paths.map(path => 'src/' + path)], {
    input: archive, stdio: ['pipe', 'ignore', 'pipe'], maxBuffer: 64 << 20,
  });
  for (const path of paths) {
    const dest = join(pre, path);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(join(retained, 'src', path), dest, { errorOnExist: true });
  }
  const baseline = sourceInventory(pre);
  check(canonical(expectedManifest(baseline)) === canonical(recorded), 'PROFORMA_LIFECYCLE_MIRROR_BASELINE_CHANGED');
  cpSync(pre, post, { recursive: true, errorOnExist: true });
  const source = prepareProformaLifecycleSource({ cwd, directory: join(directory, 'package') });
  const owned = new Set(paths);
  const changedPaths = [];
  for (const [path, item] of Object.entries(source.plan.finalInventory.files)) {
    check(owned.has(path), 'PROFORMA_LIFECYCLE_MIRROR_SCOPE_CHANGED');
    const bytes = readFileSync(join(source.cwd, 'force-app/main/default', path));
    check(digest(bytes) === item.sha256, 'PROFORMA_LIFECYCLE_MIRROR_CANDIDATE_CHANGED');
    if (!bytes.equals(readFileSync(join(pre, path)))) {
      writeFileSync(join(post, path), bytes);
      changedPaths.push('src/' + path);
    }
  }
  const final = sourceInventory(post);
  check(final.sourceTreeHash === mirror.after && canonical(final.files) === canonical(baseline.files)
    && changedPaths.length === 9, 'PROFORMA_LIFECYCLE_MIRROR_POSTIMAGE_CHANGED');
  return { baselineRoot: pre, metadataRoot: post, manifest: expectedManifest(final),
    changedPaths: ['.fcos-salesforce-mirror.json', ...changedPaths.sort()], source };
}
