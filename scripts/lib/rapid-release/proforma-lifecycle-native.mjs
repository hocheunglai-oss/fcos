import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { requireCondition as check } from './contract.mjs';
import { assertProformaLifecycleNativeInventory } from './proforma-lifecycle-inventory.mjs';

export function lifecycleCommand(program, args, cwd, env, timeout = 45_000) {
  return JSON.parse(execFileSync(program, args, { cwd, env, timeout, encoding: 'utf8',
    maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'pipe'] }) || 'null');
}

function sf(args, cwd, auth, timeout) {
  const response = lifecycleCommand('sf', [...args, '--json'], cwd, auth, timeout);
  check(response?.status === 0, 'PROFORMA_LIFECYCLE_NATIVE_READ_FAILED');
  return response.result;
}

export function readLifecycleNativeInventory({ directory, source, environment, auth, phase, verify = assertProformaLifecycleNativeInventory }) {
  const project = mkdtempSync(join(directory, 'native-inventory-'));
  try {
    for (const file of ['sfdx-project.json', 'package.xml']) cpSync(join(source.cwd, file), join(project, file));
    mkdirSync(join(project, 'force-app'));
    const result = sf(['project', 'retrieve', 'start', '--target-org', environment.alias, '--manifest', 'package.xml',
      '--target-metadata-dir', 'native', '--unzip', '--wait', '5'], project, auth, 330_000);
    check(result.done === true && result.success === true && result.status === 'Succeeded'
      && /^09S[A-Za-z0-9]{15}$/u.test(result.id), 'PROFORMA_LIFECYCLE_NATIVE_RETRIEVAL_FAILED');
    const root = join(project, 'native');
    const manifests = readdirSync(root, { recursive: true }).filter(path => path.endsWith('package.xml'));
    check(manifests.length === 1 && /^(?:unpackaged\/){1,2}package\.xml$/u.test(manifests[0]),
      'PROFORMA_LIFECYCLE_NATIVE_MANIFEST_CHANGED');
    return verify({ directory: join(root, manifests[0].slice(0, -'package.xml'.length)),
      phase, messages: result.messages || [] }).inventoryDigest;
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}


export function assertQuietLifecycleOrg({ environment, cwd, auth }) {
  const result = sf(['data', 'query', '--target-org', environment.alias, '--use-tooling-api', '--query',
    "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2"], cwd, auth);
  check(result.done && result.totalSize === 0 && result.records.length === 0, 'PROFORMA_LIFECYCLE_OTHER_DEPLOYMENT_ACTIVE');
}
