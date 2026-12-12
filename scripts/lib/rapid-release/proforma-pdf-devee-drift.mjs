import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { nativeDrift } from './proforma-pdf-promotion-source.mjs';

export function readDeveeDrift({ source, directory, environment, auth, retrieve }) {
  const project = mkdtempSync(join(directory, 'devee-drift-'));
  try {
    cpSync(join(source.plan.cwd, 'sfdx-project.json'), join(project, 'sfdx-project.json'));
    mkdirSync(join(project, 'force-app'));
    const output = 'readback';
    let result;
    try {
      // Source-format retrieval requires an output directory inside its project.
      result = retrieve(['project', 'retrieve', 'start', '--target-org', environment.alias,
        '--metadata', 'ApexClass:StemTriggerHandler', '--metadata', 'ApexTrigger:StemTrigger',
        '--output-dir', output, '--wait', '5'], project, auth, 330_000);
    } catch {
      check(false, 'PROFORMA_PDF_DEVEE_DRIFT_RETRIEVAL_FAILED');
    }
    check(result?.success === true && result.done === true && !result.messages?.length,
      'PROFORMA_PDF_DEVEE_DRIFT_RETRIEVAL_INCOMPLETE');
    const files = Object.entries(nativeDrift).map(([path, expected]) => {
      const bytes = readFileSync(join(project, output, path));
      check(Buffer.from(bytes.toString('utf8')).equals(bytes), 'PROFORMA_PDF_DEVEE_DRIFT_ENCODING_CHANGED');
      const normalized = Buffer.from(bytes.toString('utf8').replace(/\r\n/gu, '\n'));
      check(digest(normalized) === expected, 'PROFORMA_PDF_DEVEE_DRIFT_CHANGED');
      return { path, normalized };
    });
    for (const { path, normalized } of files) writeFileSync(join(source.postRoot, path), normalized);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
