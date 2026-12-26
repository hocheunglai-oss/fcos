#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow } from './lib/rapid-release/salesforce-metadata-release-owner.mjs';
import { timingClient, timingReport } from './measure-salesforce-routine-releases.mjs';

const exec = promisify(execFile);
const directory = dirname(fileURLToPath(import.meta.url));
const usage = 'Usage: node scripts/routine-salesforce-release.mjs <prepare|report> <manifest.json> <clean-candidate> <evidence-directory> [--sandbox-mirror-receipt file] [--production-mirror-receipt file]';
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function failUnless(condition, message) {
  if (!condition) throw new Error(message);
}

function save(path, value) {
  const temp = path + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temp, path);
}

export function releaseClock(file, manifestHash, start, now = new Date()) {
  if (start) {
    try {
      writeFileSync(file, JSON.stringify({ manifestHash, startedAt: now.toISOString() }) + '\n',
        { flag: 'wx', mode: 0o600, flush: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  let clock;
  try {
    clock = readJson(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  failUnless(clock.manifestHash === manifestHash && Number.isFinite(Date.parse(clock.startedAt))
    && Date.parse(clock.startedAt) <= now.valueOf(), 'ROUTINE_RELEASE_CLOCK_INVALID');
  return clock.startedAt;
}

async function collectTiming({ manifest, manifestHash, startedAt, gh }) {
  const journal = new DeploymentJournal({ github: { ...gh, candidateSha: manifest.candidateSha },
    releaseId: manifest.releaseId, manifestHash, actorIds: [41898282] });
  const chain = await journal.read();
  const receipt = chain.findLast(row => row.payload.event === 'release.waiting'
    && row.payload.data.state === 'salesforce_metadata_awaiting_production');
  if (!receipt) return { status: 'awaiting_sandbox_receipt' };

  const root = '/repos/' + targets().repository + '/actions';
  const workflow = salesforceMetadataWorkflow.split('/').at(-1);
  const decision = salesforceMetadataDecision({ phase: 'production', manifestHash, sandboxReceiptId: receipt.id });
  const created = encodeURIComponent('>=' + receipt.created_at);
  const pages = gh.pages(root + '/workflows/' + workflow + '/runs?branch=main&event=workflow_dispatch&per_page=100&created=' + created);
  const runs = pages.flatMap(page => page.workflow_runs);
  failUnless(pages.every(page => page.total_count === runs.length)
    && new Set(runs.map(run => run.id)).size === runs.length, 'ROUTINE_RELEASE_RUN_HISTORY_INCOMPLETE');
  const productionRunIds = runs.filter(run => run.display_title === decision.title).map(run => run.id).sort((a, b) => a - b);
  if (!productionRunIds.length) return { status: 'awaiting_production_run', sandboxReceiptId: receipt.id };

  const sandboxRunId = receipt.payload.data.runId;
  const firstRun = gh.read(root + '/runs/' + sandboxRunId);
  const manifestReadyAt = Date.parse(startedAt) <= Date.parse(firstRun.created_at) ? startedAt : null;
  return timingReport([{ manifest, sandboxRunId, productionRunIds, sandboxReceiptId: receipt.id, manifestReadyAt }], gh);
}

async function main() {
  const { values, positionals: [mode, manifestFile, checkout, evidence, ...extra] } = parseArgs({
    allowPositionals: true,
    options: { 'sandbox-mirror-receipt': { type: 'string' }, 'production-mirror-receipt': { type: 'string' } },
  });
  failUnless(['prepare', 'report'].includes(mode) && manifestFile && checkout && evidence && !extra.length, usage);
  const manifest = readJson(resolve(manifestFile));
  failUnless(!manifest.adoptedSandbox && !manifest.sandboxPreflightOnly && !manifest.nomBSchemaSandbox
    && !manifest.nomBQatContinuation && !manifest.nomBProduction, 'ROUTINE_RELEASE_SPECIALIZED_PATH_REQUIRED');
  const manifestHash = digest(manifest);
  const target = join(resolve(evidence), manifestHash);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const startedAt = releaseClock(join(target, 'clock.json'), manifestHash, mode === 'prepare');
  const github = providerRuntime('github');
  const env = { ...github.env, PATH: dirname(github.command) + delimiter + (github.env.PATH ?? '') };
  const run = async (script, args, timeout) => {
    const { stdout } = await exec(process.execPath, [join(directory, script), ...args], { env, timeout });
    return JSON.parse(stdout);
  };

  if (mode === 'prepare') {
    const preflight = await Promise.all(['sandbox', 'production'].map(async phase => {
      const path = values[phase + '-mirror-receipt'];
      const report = await run('salesforce-release-preflight.mjs',
        ['--phase', phase, ...(path ? ['--mirror-receipt', resolve(path)] : [])], 110_000);
      save(join(target, 'preflight-' + phase + '.json'), report);
      return { phase, findings: report.findings };
    }));
    console.error(JSON.stringify({ preflight, evidenceDirectory: target }));
    const status = await run('prepare-salesforce-release.mjs', ['prepare', resolve(manifestFile), resolve(checkout)], 35 * 60_000);
    save(join(target, 'release-status.json'), status);
    console.log(JSON.stringify(status));
  }

  const report = await collectTiming({ manifest, manifestHash, startedAt, gh: timingClient() });
  if (report.cohorts) save(join(target, 'timing.json'), report);
  console.log(JSON.stringify({ evidenceDirectory: target, timing: report }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    const code = error.stderr?.trim().split('\n').at(-1) ?? error.message;
    console.error(/^(?:[A-Z][A-Z0-9_]+|Usage: .+)$/u.test(code) ? code : 'ROUTINE_SALESFORCE_RELEASE_STOPPED');
    process.exitCode = 1;
  });
}
