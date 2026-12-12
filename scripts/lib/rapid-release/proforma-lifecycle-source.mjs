import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { readReviewedInventory } from '../salesforce-reviewed-release.mjs';
import { prepareProformaDateSource } from './proforma-date-devee-source.mjs';

export const lifecycleBaselineSha = 'a099f53aa5468fc9733af8d3ce106c7f7c64d542';
export const lifecycleCandidateSha = '1cf322bdc6888bba7a5bea756e15f818bdcbf470';
export const lifecycleTestPlan = Object.freeze({level:'RunSpecifiedTests', tests:Object.freeze(['FcosBuyerInvoiceEurV2Test','FcosBuyerInvoiceHkdV2Test','FcosBuyerInvoiceValuationV2Test','FcosNativeEntryIntegrationTest','FcosNativeInvoiceControllerTest','FcosNativeInvoiceValuationV2Test','FcosSupplierInvoiceValuationV2Test','FcosTradeProformaServiceTest','InvoiceControllerTest','InvoiceReplacementTest','InvoiceTriggerHandlerTest']), minimumTests:60});
export const lifecycleConvertedPackageSha256 = '103cd972d3e46eae15836a6431e7913e01981288523bfca745ca8bc6b309f4c2';
const base = new URL('../../../config/proforma-lifecycle/', import.meta.url);
const expected = { 'candidate.patch':'d690d6093dfbcd2bd0f7b1ea956f31f9f1ca1ad63bb70d3128830cc4e7081772', 'candidate.commit':'abfe2f14f90daa68120a84c2c0cf6431014fe76ad3a9ce78352adf64704e8cc3', 'package.xml':'8239efc2084b870694eda7fecdd34966db0bffd550845521d1caee3a020d24fb', 'files.json':'d7ffa7f9e04ecc6c506d08a2ddf534f33c34e9f6dac17136bffca51c852bea03' };
const members = ['ApexClass:FcosBuyerInvoiceValuationV2','ApexClass:FcosBuyerInvoiceValuationV2Test','ApexClass:FcosTradeDocumentValuationV2','ApexClass:InvoiceController','ApexTrigger:InvoiceTrigger','LightningComponentBundle:fcbInvoiceForm','LightningComponentBundle:fcbStemProcessing'];
export const lifecyclePlanFingerprint = digest({baselineSha:lifecycleBaselineSha,candidateSha:lifecycleCandidateSha, inputs:expected,members,testPlan:lifecycleTestPlan,convertedPackageSha256:lifecycleConvertedPackageSha256});

export function prepareProformaLifecycleSource({cwd, directory}) {
  const input = Object.fromEntries(Object.entries(expected).map(([name, hash]) => {
    const bytes = readFileSync(new URL(name, base));
    check(digest(bytes) === hash, 'PROFORMA_LIFECYCLE_SOURCE_INPUT_CHANGED');
    return [name, bytes];
  }));
  const files = JSON.parse(input['files.json'].toString('utf8'));
  check(Object.keys(files).length === 20, 'PROFORMA_LIFECYCLE_PACKAGE_INVALID');
  const temp = mkdtempSync(join(tmpdir(), 'fcos-proforma-lifecycle-index-'));
  const env = {PATH:process.env.PATH, HOME:process.env.HOME, GIT_INDEX_FILE:join(temp,'index'), GIT_NO_REPLACE_OBJECTS:'1'};
  const git = (args, data) => execFileSync('git',args,{cwd,input:data,encoding:'utf8',stdio:['pipe','pipe','pipe'],maxBuffer:32*1024*1024,env}).trim();
  try {
    const baseline = prepareProformaDateSource({ cwd, directory: join(temp, 'verified-pdf-baseline') });
    check(baseline.candidateSha === lifecycleBaselineSha, 'PROFORMA_LIFECYCLE_PDF_BASELINE_CHANGED');
    check(git(['rev-parse','--verify',`${lifecycleBaselineSha}^{commit}`]) === lifecycleBaselineSha && git(['hash-object','-t','commit','--stdin'],input['candidate.commit']) === lifecycleCandidateSha, 'PROFORMA_LIFECYCLE_COMMIT_CHANGED');
    git(['read-tree',lifecycleBaselineSha]);
    git(['apply','--cached','--unidiff-zero','--whitespace=error','-'],input['candidate.patch']);
    const tree = git(['write-tree']);
    check(tree === '3515eb577d4b50af059aa2a4477664f95b12f2dc' && git(['rev-parse',`${tree}:force-app/main/default`]) === '0318bad1e7350404b60b58133a72edf1e6979dc2', 'PROFORMA_LIFECYCLE_TREE_CHANGED');
    check(git(['hash-object','-t','commit','-w','--stdin'],input['candidate.commit']) === lifecycleCandidateSha, 'PROFORMA_LIFECYCLE_COMMIT_CHANGED');
    const root = join(directory,'force-app/main/default');
    for (const [path, hash] of Object.entries(files)) {
      check(/^(classes|triggers|lwc)\/[A-Za-z0-9_./-]+$/.test(path) && !path.split('/').includes('..'), 'PROFORMA_LIFECYCLE_PATH_INVALID');
      const bytes = execFileSync('git',['show',`${lifecycleCandidateSha}:force-app/main/default/${path}`],{cwd,env,maxBuffer:4*1024*1024});
      check(digest(bytes) === hash && !bytes.includes(Buffer.from('\r')) && Buffer.from(bytes.toString('utf8')).equals(bytes), 'PROFORMA_LIFECYCLE_FILE_CHANGED');
      const target = join(root,path); mkdirSync(dirname(target),{recursive:true}); writeFileSync(target,bytes,{flag:'wx'});
    }
    writeFileSync(join(directory,'package.xml'),input['package.xml'],{flag:'wx'});
    writeFileSync(join(directory,'sfdx-project.json'),JSON.stringify({packageDirectories:[{path:'force-app',default:true}],namespace:'',sourceApiVersion:'67.0'}),{flag:'wx'});
    const finalInventory = readReviewedInventory(root);
    check(Object.keys(finalInventory.files).length === 20, 'PROFORMA_LIFECYCLE_PACKAGE_INVALID');
    const components = members.map(id => {
      const [type,name] = id.split(':');
      const paths = Object.keys(files).filter(path => type === 'LightningComponentBundle' ? path.startsWith(`lwc/${name}/`) : path.startsWith(`${type === 'ApexClass' ? 'classes' : 'triggers'}/${name}.`));
      check(paths.length > 0, 'PROFORMA_LIFECYCLE_PACKAGE_INVALID');
      return {id,files:paths};
    });
    check(new Set(components.flatMap(c=>c.files)).size === 20, 'PROFORMA_LIFECYCLE_PACKAGE_INVALID');
    const plan = {manifestPath:'package.xml',manifest:members,review:{components},binding:{manifestSha256:expected['package.xml'],testPlan:lifecycleTestPlan},finalInventory};
    return {cwd:directory,plan,planFingerprint:lifecyclePlanFingerprint,candidateSha:lifecycleCandidateSha,baselineSha:lifecycleBaselineSha};
  } finally { rmSync(temp,{recursive:true,force:true}); }
}
