import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { components } from './proforma-pdf-promotion-source.mjs';

const pinFile = new URL('../../../config/proforma-date-devee/pdf-promotion-inventory.json', import.meta.url);
export const inventoryPins = JSON.parse(readFileSync(pinFile, 'utf8'));
export const inventoryPinDigest = digest(inventoryPins);

function filesBelow(root, directory = root) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    check(entry.isFile() || entry.isDirectory(), 'PROFORMA_PDF_NATIVE_RETRIEVAL_INVALID_PATH');
    return entry.isDirectory() ? filesBelow(root, path) : [relative(root, path)];
  });
}

export function assertProformaPdfNativeFiles(files, messages, phase) {
  check(['before', 'after'].includes(phase), 'PROFORMA_PDF_NATIVE_PHASE_CHANGED');
  const expected = phase === 'before' ? inventoryPins.qatPreimage : inventoryPins.deveePostimage;
  const expectedMessages = phase === 'before' ? [{
    fileName: 'unpackaged/package.xml',
    problem: "Entity of type 'ApexPage' named '" + inventoryPins.qatMissingApexPage + "' cannot be found",
  }] : [];
  check(digest(messages) === digest(expectedMessages) && digest(files) === digest(expected),
    'PROFORMA_PDF_NATIVE_INVENTORY_CHANGED');
  return digest(files);
}

export function readProformaPdfNativeInventory({ directory, source, environment, auth, phase }) {
  check(environment.isSandbox === true && (environment.key === 'qat'
    || environment.key === 'devee' && phase === 'after'), 'PROFORMA_PDF_NATIVE_INVENTORY_SCOPE_CHANGED');
  return retrieveProformaPdfInventory({ directory, source, environment, auth, phase });
}

export function readProformaPdfProductionInventory({ directory, source, environment, auth, phase }) {
  const production = fcosSalesforceEnvironment('production');
  check(environment.key === production.key && environment.isSandbox === false
    && environment.orgId === production.orgId && environment.username === production.username
    && environment.alias === production.alias, 'PROFORMA_PDF_PRODUCTION_INVENTORY_SCOPE_CHANGED');
  return retrieveProformaPdfInventory({ directory, source, environment, auth, phase });
}

function retrieveProformaPdfInventory({ directory, source, environment, auth, phase }) {
  check(['before', 'after'].includes(phase), 'PROFORMA_PDF_NATIVE_PHASE_CHANGED');
  const target = mkdtempSync(join(directory, 'metadata-'));
  try {
    cpSync(join(source.plan.cwd, 'sfdx-project.json'), join(target, 'sfdx-project.json'));
    cpSync(join(source.plan.cwd, 'package.xml'), join(target, 'package.xml'));
    mkdirSync(join(target, 'force-app'));
    const command = ['project', 'retrieve', 'start', '--target-org', environment.alias, '--manifest', 'package.xml',
      '--target-metadata-dir', 'native', '--unzip', '--wait', '5', '--json'];
    const reply = JSON.parse(execFileSync('sf', command, {
      cwd: target, env: auth, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 330_000, maxBuffer: 8 * 1024 * 1024,
    }));
    const { result } = reply;
    check(reply.status === 0 && result.done === true && result.success === true && result.status === 'Succeeded'
      && /^09S[A-Za-z0-9]{15}$/u.test(result.id), 'PROFORMA_PDF_NATIVE_RETRIEVAL_FAILED');
    const root = join(target, 'native');
    const allFiles = filesBelow(root);
    const manifests = allFiles.filter(file => basename(file) === 'package.xml');
    check(manifests.length === 1, 'PROFORMA_PDF_NATIVE_MANIFEST_CHANGED');
    const manifestRoot = manifests[0].slice(0, -'package.xml'.length);
    const nativePaths = Object.keys(inventoryPins.deveePostimage);
    for (const file of allFiles) {
      if (file === manifests[0] || file === 'unpackaged.zip') continue;
      check(file.startsWith(manifestRoot) && nativePaths.includes(file.slice(manifestRoot.length)),
        'PROFORMA_PDF_NATIVE_RETRIEVAL_UNEXPECTED_RESOURCE');
    }
    const files = Object.fromEntries(allFiles.filter(file => file !== manifests[0] && file !== 'unpackaged.zip')
      .map(file => [file.slice(manifestRoot.length), digest(readFileSync(join(root, file)))]));
    return { retrieveJob: result.id, inventoryDigest: assertProformaPdfNativeFiles(files, result.messages || [], phase) };
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
}

export function assertProformaPdfDeveeLineage(requests, reports) {
  const baseline = inventoryPins.deveeBaselineJob;
  const affected = inventoryPins.deveeScopedJobs;
  const originalPdf = components.map(component => component.id)
    .filter(member => member !== 'LightningComponentBundle:fcbInvoiceForm');
  const expectedJobs = [baseline, ...Object.keys(affected)].sort();
  check(digest(requests.map(request => request.Id).sort()) === digest(expectedJobs)
    && requests.every(request => request.CheckOnly === false && request.Status === 'Succeeded'),
  'PROFORMA_PDF_DEVEE_DEPLOYMENT_LINEAGE_CHANGED');
  const baselineReport = reports.get(baseline);
  check(baselineReport?.id === baseline && baselineReport.done === true && baselineReport.success === true
    && baselineReport.status === 'Succeeded' && baselineReport.checkOnly === false
    && Number(baselineReport.numberComponentsTotal) === 868, 'PROFORMA_PDF_DEVEE_BASELINE_NOT_VERIFIED');
  for (const [id, scope] of Object.entries(affected)) {
    const report = reports.get(id);
    const expected = scope === 'originalPdf' ? originalPdf : scope;
    const entries = [report?.details?.componentSuccesses || []].flat()
      .filter(entry => entry.componentType !== '' || entry.fullName !== 'package.xml');
    const actual = entries.map(entry => entry.componentType + ':' + entry.fullName);
    check(report?.id === id && report.done === true && report.success === true && report.status === 'Succeeded'
      && report.checkOnly === false && report.rollbackOnError === true
      && Number(report.numberComponentsTotal) === expected.length
      && entries.every(entry => entry.success === true && entry.deleted === false)
      && digest(actual.sort()) === digest([...expected].sort()), 'PROFORMA_PDF_DEVEE_DEPLOYMENT_SCOPE_CHANGED');
  }
  return digest(expectedJobs);
}
