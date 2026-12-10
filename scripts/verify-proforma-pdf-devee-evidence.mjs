import { readFileSync } from 'node:fs';
import { inspectProformaPdfDeveeJobs, original } from './lib/rapid-release/proforma-pdf-devee-jobs.mjs';
import { verifyProformaPdfDeveeSource } from './lib/rapid-release/proforma-pdf-devee-source.mjs';

const [validationPath, deploymentPath, ...extra] = process.argv.slice(2);
if (!validationPath || !deploymentPath || extra.length) {
  throw new Error('Pass the exact Salesforce CLI validation and deployment JSON reports.');
}

const result = path => {
  const report = JSON.parse(readFileSync(path, 'utf8'));
  if (report.status !== 0 || !report.result) throw new Error('PROFORMA_PDF_SALESFORCE_REPORT_REQUIRED');
  return report.result;
};

const source = verifyProformaPdfDeveeSource({ cwd: process.cwd(), candidate: original.candidate });
const jobs = inspectProformaPdfDeveeJobs({
  validationReport: result(validationPath),
  deploymentReport: result(deploymentPath),
});

console.log(JSON.stringify({
  source,
  jobs,
  eligibleForProtectedAdoptionFromTheseReports: false,
}, null, 2));
