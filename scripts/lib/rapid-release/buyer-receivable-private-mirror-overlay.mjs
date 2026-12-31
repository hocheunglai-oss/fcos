import { createHash } from 'node:crypto';
import { copyFileSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { expectedManifest, sourceInventory } from '../../sync-salesforce-shared-repository.mjs';

const manifest = '.fcos-salesforce-mirror.json';
const classes = ['classes/StemProcessingController.cls', 'classes/StemProcessingControllerTest.cls'];
const bundle = 'lwc/fcbStemPayment/fcbStemPayment.';
const changed = [...classes, bundle + 'html', bundle + 'js'];
const members = Object.freeze([...changed, ...classes.map(name => name + '-meta.xml'), bundle + 'js-meta.xml'].sort());

// The dispatcher must independently verify the exact parent, authenticated owner,
// native DEVEE proof and approval. These local byte pins convey no write authority.
export const buyerReceivableMirrorPins = Object.freeze({
  parent: 'd43eb3185904114a6792083482cb2ddd65400e7d',
  pullRequest: 9,
  manifestHash: 'dacda038377bf88ff8d83d488cfa048d855c73c547fca519d19dfa29c47923b3',
  fullBeforeHash: 'd9c5d662f28390b1fda472413d2611acb1b44531a3079b26d41e4ce8fe8b4697',
  beforeHash: 'd5a7214ed1b0e18f102ce35f370c30bec425aac9e120d351d206a4a61005d942',
  candidateHash: '51fde5f023b0e92c56c2df51265fda0f4e13d9acd9325ce5af5ed173028f2c5d',
  fullAfterHash: '226bd5bfa80287c69b4897aeb01c08ae59b5dd08da7c892bc8a12d615a9125d2',
  afterHash: '66dd652f33f1740edca09b18341c1c8cd0438d0c49041c4c18162caeffcf3e6d',
  members,
  changedPaths: Object.freeze([manifest, ...changed.map(name => 'src/' + name)].sort()),
});
const pin = buyerReceivableMirrorPins;
function requireMatch(condition, code) {
  if (!condition) throw new Error('BUYER_RECEIVABLE_OVERLAY_' + code);
}

// Check file types before invoking sourceInventory, which follows links.
// Reject indirect aliases in parent directories, including scratch locations.
function directoryPath(path) {
  const absolute = resolve(path);
  for (let current = absolute; current !== dirname(current); current = dirname(current)) {
    requireMatch(lstatSync(current).isDirectory(), 'UNSAFE_DIRECTORY');
  }
  return absolute;
}

function inventory(root, expectedHash, size, code) {
  function inspect(path) {
    for (const name of readdirSync(path)) {
      const child = join(path, name);
      const stat = lstatSync(child);
      if (stat.isDirectory()) inspect(child);
      else requireMatch(stat.isFile() && stat.nlink === 1, 'UNSAFE_ENTRY');
    }
  }
  inspect(directoryPath(root));
  const result = sourceInventory(root);
  requireMatch(result.files.length === size && result.sourceTreeHash === expectedHash, code);
  return result;
}

function copy(source, target, name) {
  const destination = join(target, name);
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  copyFileSync(join(source, name), destination, constants.COPYFILE_EXCL);
}

// checkout contains a clean extraction of the private parent's src and manifest.
// candidateRoot is the isolated seven-file source package. directory belongs to
// the caller, which must dispose of the whole private workspace in finally.
export function prepareBuyerReceivableMirrorOverlay({ checkout, directory, candidateRoot }) {
  const full = join(directoryPath(checkout), 'src');
  const scratch = directoryPath(directory);
  for (const root of [full, directoryPath(candidateRoot)]) {
    const child = relative(root, scratch);
    requireMatch(child === '..' || child.startsWith('../'), 'OUTPUT_INSIDE_SOURCE');
  }
  const candidate = inventory(candidateRoot, pin.candidateHash, 7, 'CANDIDATE_CHANGED');
  requireMatch(JSON.stringify(candidate.files) === JSON.stringify(members), 'PACKAGE_SCOPE');
  const parent = inventory(full, pin.fullBeforeHash, 2197, 'PARENT_CHANGED');
  const ownershipPath = join(checkout, manifest);
  const stat = lstatSync(ownershipPath);
  requireMatch(stat.isFile() && stat.nlink === 1, 'UNSAFE_ENTRY');
  const bytes = readFileSync(ownershipPath);
  requireMatch(createHash('sha256').update(bytes).digest('hex') === pin.manifestHash, 'OWNERSHIP_CHANGED');
  const recorded = JSON.parse(bytes);
  const owned = new Set(recorded.files);
  requireMatch(owned.size === 1289 && recorded.files.length === owned.size
    && recorded.files.every(name => parent.files.includes(name))
    && members.every(name => owned.has(name) === name.startsWith('classes/')), 'OWNERSHIP_CHANGED');

  const work = mkdtempSync(join(scratch, 'buyer-receivable-'));
  const baselineMetadataRoot = join(work, 'owned-prior');
  const metadataRoot = join(work, 'owned-successor');
  const fullAfter = join(work, 'full-successor');
  const delta = [manifest];
  // All three bundle files already exist in src. Its descriptor enters the
  // ownership manifest without a Git content change.
  for (const name of parent.files) {
    const reviewed = members.includes(name);
    const source = reviewed ? candidateRoot : full;
    if (reviewed && !readFileSync(join(full, name)).equals(readFileSync(join(source, name)))) {
      delta.push('src/' + name);
    }
    if (owned.has(name)) copy(full, baselineMetadataRoot, name);
    if (owned.has(name) || reviewed) copy(source, metadataRoot, name);
    copy(source, fullAfter, name);
  }
  requireMatch(JSON.stringify(delta.sort()) === JSON.stringify(pin.changedPaths), 'GIT_DELTA_CHANGED');
  const assertUnchanged = () => {
    const prior = inventory(baselineMetadataRoot, pin.beforeHash, 1289, 'BASELINE_CHANGED');
    requireMatch(JSON.stringify(expectedManifest(prior)) === JSON.stringify(recorded), 'OWNERSHIP_CHANGED');
    inventory(metadataRoot, pin.afterHash, 1292, 'SUCCESSOR_CHANGED');
    inventory(fullAfter, pin.fullAfterHash, 2197, 'FULL_SUCCESSOR_CHANGED');
  };
  assertUnchanged();
  return Object.freeze({ baselineMetadataRoot, metadataRoot, changedPaths: pin.changedPaths,
    beforeHash: pin.beforeHash, afterHash: pin.afterHash, fullAfterHash: pin.fullAfterHash, assertUnchanged });
}
