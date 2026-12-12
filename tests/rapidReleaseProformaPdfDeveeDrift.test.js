import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import { readDeveeDrift } from '../scripts/lib/rapid-release/proforma-pdf-devee-drift.mjs';

test('the Salesforce CLI receives a project-relative drift retrieval destination and sanitized failures', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-drift-retrieve-'));
  try {
    const cwd = join(directory, 'package'), postRoot = join(directory, 'post');
    mkdirSync(cwd);
    mkdirSync(postRoot);
    const bytes = '{"packageDirectories":[{"path":"force-app","default":true}],"sourceApiVersion":"67.0"}';
    writeFileSync(join(cwd, 'sfdx-project.json'), bytes);
    let observed;
    const retrieve = (args, project) => {
      const output = args[args.indexOf('--output-dir') + 1];
      observed = { project, output, config: readFileSync(join(project, 'sfdx-project.json'), 'utf8') };
      throw new Error('private CLI detail');
    };
    assert.throws(() => readDeveeDrift({ source: { plan: { cwd }, postRoot }, directory, environment: { alias: 'fcos-devee' },
      auth: {}, retrieve }), error => error.message === 'PROFORMA_PDF_DEVEE_DRIFT_RETRIEVAL_FAILED');
    assert.equal(observed.config, bytes);
    assert.ok(observed.project.startsWith(directory + '/devee-drift-'));
    assert.equal(isAbsolute(observed.output), false);
    assert.equal(observed.output.includes('..'), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
