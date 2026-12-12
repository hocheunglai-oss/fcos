import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareProformaDateSource } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { candidateSha, components } from '../scripts/lib/rapid-release/proforma-pdf-promotion-source.mjs';
import { correctedComponents, fixtureCandidate, fixtureComponents, prepareProformaPdfFixtureSource }
  from '../scripts/lib/rapid-release/proforma-pdf-qat-fixture-source.mjs';

test('reconstructs only the reviewed fixture changes and excludes mirror-only native drift from deploys', () => {
  const worktree = process.cwd();
  const git = (...args) => execFileSync('git', args, { cwd: worktree, maxBuffer: 64 << 20 });
  const sourceRoot = 'force-app/main/default';
  const folder = mkdtempSync(join(tmpdir(), 'fcos-proforma-pdf-fixture-test-'));
  try {
    prepareProformaDateSource({ cwd: worktree, directory: join(folder, 'date-source') });
    execFileSync('tar', ['-xf', '-', '-C', folder], { input: git('archive', candidateSha, sourceRoot) });
    writeFileSync(join(folder, 'sfdx-project.json'), '{}');
    const source = { candidateSha, postRoot: join(folder, sourceRoot), plan: { cwd: folder } };
    const fixed = prepareProformaPdfFixtureSource({ cwd: worktree, directory: join(folder, 'recovery'), originalSource: source });
    assert.equal(fixed.fixtureCandidate, fixtureCandidate);
    assert.deepEqual(fixed.plans.devee.manifest, fixtureComponents.map(component => component.id));
    assert.deepEqual(fixed.plans.qat.manifest, correctedComponents.map(component => component.id));
    assert.deepEqual(fixed.plans.qat.manifest.slice(0, components.length), components.map(component => component.id));
    assert.equal(Object.keys(fixed.plans.devee.finalInventory.files).length, 8);
    assert.equal(Object.keys(fixed.plans.qat.finalInventory.files).length, 36);
    const revisedFiles = new Set(fixtureComponents.map(component => component.files[0]));
    for (const [relative] of Object.entries(fixed.plans.qat.finalInventory.files)) {
      const bytes = readFileSync(join(fixed.plans.qat.cwd, sourceRoot, relative));
      if (revisedFiles.has(relative)) {
        assert.notDeepEqual(bytes, readFileSync(join(source.postRoot, relative)));
        assert.match(bytes.toString('utf8'), /^@isTest\s+/iu);
      } else assert.deepEqual(bytes, readFileSync(join(source.postRoot, relative)));
    }
    assert.ok(!fixed.plans.qat.manifest.some(member => /StemTrigger/u.test(member)));
    assert.throws(() => prepareProformaPdfFixtureSource({ cwd: worktree, directory: join(folder, 'invalid'),
      originalSource: { ...source, candidateSha: fixtureCandidate } }), /FIXTURE_BASE_CHANGED/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('replays the original failed QAT report from the protected checkout before verifying its digest', () => {
  const entrypoint = readFileSync(new URL('../scripts/release-proforma-pdf-qat-fixture-recovery.mjs', import.meta.url), 'utf8');
  const readback = /const oldReport = sf\(\['project', 'deploy', 'report', '--target-org', qat\.alias, '--job-id', original\.validationJob\],\s*([^,]+), auth, 90000, true\)/u.exec(entrypoint);
  assert.ok(readback);
  assert.equal(readback[1], 'cwd');
  assert.ok(entrypoint.indexOf(readback[0]) < entrypoint.indexOf('await closeOriginalPdfQatFailure(github, oldReport, assertOwner)'));
});
