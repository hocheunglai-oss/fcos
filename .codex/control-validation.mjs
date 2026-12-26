import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CONTROL_FILES = Object.freeze(['.codex/config.toml', '.codex/setup.mjs', '.codex/control-validation.mjs']);
export const GUIDANCE_FILES = Object.freeze([
  'AGENTS.md',
  'force-app/AGENTS.md',
  'src/AGENTS.md',
  'supabase/AGENTS.md',
  'docs/codex-operations.md',
  '.codex/README.md',
]);
// Bind the pilot to the exact account without publishing its email address.
export function profileForConnection(profiles, connection) {
  if (typeof connection !== 'string' || !connection) return undefined;
  const key = connection.startsWith('outlook.pilot.')
    ? 'outlook.pilot.sha256.' + createHash('sha256').update(connection).digest('hex')
    : connection;
  return Object.hasOwn(profiles, key) ? profiles[key] : undefined;
}
export function verifyCodexControls(root) {
  if (!lstatSync(join(root, '.codex')).isDirectory()) throw new Error('FCOS control directory must be a regular directory.');
  const read = (file) => {
    if (!lstatSync(join(root, file)).isFile()) throw new Error('FCOS controls must be regular files.');
    return readFileSync(join(root, file));
  };
  const policy = JSON.parse(read('.codex/control-policy.json'));
  if (policy.schemaVersion !== 1 || !Number.isInteger(policy.revision) || policy.revision < 1 || policy.nodeMajor !== 24) throw new Error('FCOS control policy is invalid.');
  const config = read('.codex/config.toml').toString('utf8');
  // The hashes bind the complete TOML rather than a partial hand-written parser.
  for (const [key, expected] of [['sandbox_mode', 'workspace-write'], ['approval_policy', 'on-request'], ['approvals_reviewer', 'auto_review']]) {
    const firstSection = config.split(/^\[/m)[0];
    const values = [...firstSection.matchAll(new RegExp(`^${key}\\s*=\\s*"([^"]+)"\\s*$`, 'gm'))];
    if (values.length !== 1 || values[0][1] !== expected) throw new Error('FCOS control defaults are invalid.');
  }
  if (!/\[agents\]\s*max_concurrent_threads_per_session\s*=\s*2\b/.test(config)) throw new Error('FCOS agent limit must remain two.');
  if (/^\s*(?:password|access_token|refresh_token|api_key|client_secret)\s*=/im.test(config)) throw new Error('Credential assignments are forbidden in FCOS controls.');
  // Immutable pre-doctor candidates retain their admitted control contract. A
  // revision label alone cannot opt a new validator out of the entrypoint gate.
  const historicalValidator = policy.revision <= 3
    && policy.files?.['.codex/control-validation.mjs'] === '10ee550f146920a7d6fcb4353c20f023d20136b8ce031830c6af82b6b99ff814';
  if (policy.revision <= 3 && !historicalValidator) throw new Error('FCOS historical control contract mismatch.');
  const packageData = JSON.parse(read('package.json'));
  if (!historicalValidator && (packageData?.scripts?.['verify:controls'] !== 'node scripts/fcos-project-doctor.mjs --controls'
      || packageData?.scripts?.['release:readiness'] !== 'node scripts/fcos-project-doctor.mjs --release-readiness')) {
    throw new Error('FCOS control diagnostic entrypoints are invalid.');
  }
  const boundFiles = policy.revision >= 13 ? [...CONTROL_FILES, ...GUIDANCE_FILES] : CONTROL_FILES;
  if (Object.keys(policy.files || {}).length !== boundFiles.length) throw new Error('FCOS control file inventory is invalid.');
  for (const file of boundFiles) {
    const parent = dirname(file);
    if (parent !== '.' && !lstatSync(join(root, parent)).isDirectory()) {
      throw new Error(`FCOS control parent must be a regular directory: ${parent}.`);
    }
    if (createHash('sha256').update(read(file)).digest('hex') !== policy.files[file]) throw new Error(`FCOS control revision mismatch: ${file}.`);
  }
  const result = { schemaVersion: 1, revision: policy.revision, nodeMajor: policy.nodeMajor, verified: true };
  if (policy.revision >= 7) {
    const profiles = policy.chromeRemoteProfiles;
    const connections = ['github', 'vercel', 'supabase', 'salesforce.devee', 'salesforce.qat',
      'salesforce.production', 'salesforce.sharedMirror', 'googleDrive.marketReports'];
    const outlookPilot = 'outlook.pilot.sha256.cfe1d790d2f567134cc9b1a5432e7f25b4c7b48b7f9fbada2c5c88d2168b5968';
    if (policy.revision >= 8) connections.push(outlookPilot);
    if (policy.revision >= 14) connections.push('salesforce.fcosfxuat');
    if (!profiles || Object.keys(profiles).length !== connections.length
        || connections.some((connection) => !['Otto', 'Vincent'].includes(profiles[connection]))
        || (policy.revision >= 8 && profiles[outlookPilot] !== 'Otto')) {
      throw new Error('FCOS Chrome Remote profile defaults are invalid.');
    }
    if (policy.revision >= 11) {
      const vincent = new Set(['salesforce.production', 'googleDrive.marketReports']);
      if (connections.some(key => profiles[key] !== (vincent.has(key) ? 'Vincent' : 'Otto'))) {
        throw new Error('FCOS Chrome profile does not match the connection.');
      }
    }
    result.chromeRemoteProfiles = profiles;
  }
  if (policy.revision >= 9) {
    const seatSwaps = policy.temporarySalesforceSeatSwaps;
    if (!seatSwaps || Object.keys(seatSwaps).length !== 2 || seatSwaps.devee !== true || seatSwaps.qat !== true) {
      throw new Error('FCOS temporary Salesforce seat swap policy is invalid.');
    }
    result.temporarySalesforceSeatSwaps = seatSwaps;
  }
  return result;
}
