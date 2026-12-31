import assert from 'node:assert/strict';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { expectedManifest, sourceInventory } from '../scripts/sync-salesforce-shared-repository.mjs';
import { buyerReceivableMirrorPins as pin, prepareBuyerReceivableMirrorOverlay as prepare }
  from '../scripts/lib/rapid-release/buyer-receivable-private-mirror-overlay.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'receivable-overlay-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const candidateRoot = join(directory, 'reviewed');
  const checkout = join(directory, 'parent');
  mkdirSync(candidateRoot);
  mkdirSync(join(checkout, 'src'), { recursive: true });
  return { directory, checkout, candidateRoot };
}

test('only the two Apex bodies, two Lightning bodies and manifest may change Git bytes', () => {
  assert.equal(pin.members.length, 7);
  assert.deepEqual(pin.changedPaths, ['.fcos-salesforce-mirror.json',
    'src/classes/StemProcessingController.cls', 'src/classes/StemProcessingControllerTest.cls',
    'src/lwc/fcbStemPayment/fcbStemPayment.html', 'src/lwc/fcbStemPayment/fcbStemPayment.js']);
  assert.throws(() => pin.changedPaths.push('src/extra'), TypeError);
  assert.throws(() => { pin.afterHash = pin.beforeHash; }, TypeError);
});

test('rejects missing or unreviewed bytes before materializing anything', t => {
  const input = fixture(t);
  assert.throws(() => prepare(input), /CANDIDATE_CHANGED/);
  for (const name of pin.members) {
    const path = join(input.candidateRoot, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'not reviewed');
  }
  assert.throws(() => prepare(input), /CANDIDATE_CHANGED/);
  writeFileSync(join(input.candidateRoot, 'extra'), 'undeclared');
  assert.throws(() => prepare(input), /CANDIDATE_CHANGED/);
  assert.throws(() => prepare({ ...input, directory: input.candidateRoot }), /OUTPUT_INSIDE_SOURCE/);
});

test('rejects symlink roots, descendants and nonregular entries before reading them', async t => {
  const input = fixture(t);
  const alias = join(input.directory, 'alias');
  symlinkSync(input.candidateRoot, alias);
  assert.throws(() => prepare({ ...input, candidateRoot: alias }), /UNSAFE_DIRECTORY/);
  assert.throws(() => prepare({ ...input, checkout: alias }), /UNSAFE_DIRECTORY/);
  const { createServer } = await import('node:net');
  const socket = createServer();
  const path = join(input.candidateRoot, 'socket');
  await new Promise((resolve, reject) => socket.once('error', reject).listen(path, resolve));
  try {
    assert.throws(() => prepare(input), /UNSAFE_ENTRY/);
  } finally {
    await new Promise(resolve => socket.close(resolve));
  }
  symlinkSync(join(input.directory, 'absent'), join(input.candidateRoot, 'link'));
  assert.throws(() => prepare(input), /UNSAFE_ENTRY/);
});

// Local qualification can exercise the real immutable inputs without placing
// any private metadata in this repository or in the test output.
const parent = process.env.FCOS_RECEIVABLE_PARENT_FIXTURE;
const source = process.env.FCOS_RECEIVABLE_REVIEWED_FIXTURE;
test('private parent → exact reviewed successor, preserving every unrelated byte', {
  skip: !parent || !source ? 'Requires the two local private fixture directories' : false,
}, t => {
  const input = fixture(t);
  for (const name of pin.members) {
    const path = join(input.candidateRoot, name);
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(join(source, name), path);
  }
  assert.throws(() => prepare(input), /PARENT_CHANGED/);
  symlinkSync(parent, join(input.checkout, 'src', 'link'));
  assert.throws(() => prepare(input), /UNSAFE_ENTRY/);
  const result = prepare({ ...input, checkout: parent });
  const before = sourceInventory(result.baselineMetadataRoot);
  const after = sourceInventory(result.metadataRoot);
  assert.equal(before.files.length, 1289);
  assert.equal(after.files.length, 1292);
  assert.equal(before.sourceTreeHash, pin.beforeHash);
  assert.equal(after.sourceTreeHash, pin.afterHash);
  assert.equal(result.fullAfterHash, pin.fullAfterHash);
  assert.deepEqual(after.files.filter(name => !before.files.includes(name)),
    pin.members.filter(name => name.startsWith('lwc/')));
  const delta = ['.fcos-salesforce-mirror.json'];
  for (const name of expectedManifest(after).files) {
    const current = readFileSync(join(result.metadataRoot, name));
    const original = readFileSync(join(parent, 'src', name));
    if (!current.equals(original)) delta.push('src/' + name);
    if (before.files.includes(name)) {
      assert.ok(original.equals(readFileSync(join(result.baselineMetadataRoot, name))));
    }
    if (pin.members.includes(name)) assert.ok(current.equals(readFileSync(join(source, name))));
  }
  assert.deepEqual(delta.sort(), result.changedPaths);
  assert.ok(lstatSync(result.metadataRoot).isDirectory());
  result.assertUnchanged();
  writeFileSync(join(result.metadataRoot, 'unreviewed'), 'no');
  assert.throws(result.assertUnchanged, /SUCCESSOR_CHANGED/);
});
