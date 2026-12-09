import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { materializeStemFixedSource } from './stem-fixed-source.mjs';

export const baseline = '958a485315cc24d7f056462eac659ebb4825e06e';
export const candidate = '28799a4e687bd1b2360646981349dfbcb45edb27';
export const metadata = 'force-app/main/default';
export const baselineHash = '689d922f7c21b9f60cf9551f897b2158b65172723a691b4ba27ad2f00c883e82';
export const sourceHash = '916a74ea54d265d298494e18f17635996d1e81b971f112304658049bc634d278';
export const bundle = 'fcbInvoiceForm';
export const files = [bundle+'.html',bundle+'.js',bundle+'.js-meta.xml','invoicePaymentTerms.js','invoiceVesselText.js'].map(file=>'lwc/'+bundle+'/'+file);
export const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Package xmlns="http://soap.sforce.com/2006/04/metadata">
    <types>
        <members>fcbInvoiceForm</members>
        <name>LightningComponentBundle</name>
    </types>
    <version>67.0</version>
</Package>
`;
export const testPlan = { level:'RunSpecifiedTests', tests:['FcosBuyerInvoiceValuationV2Test'], minimumTests:1 };
export const scope = 'LightningComponentBundle:' + bundle;
export const fingerprint = digest({baseline,candidate,sourceHash,scope,files,xml,testPlan});
const controllerData = new URL('../../../config/hk2627965t/', import.meta.url);

export function materializeProformaSource(cwd) {
  materializeStemFixedSource(cwd);
  const patch = readFileSync(new URL('candidate.patch',controllerData));
  const commit = readFileSync(new URL('candidate.commit',controllerData));
  check(digest(patch) === '920393457213037143d420a497d22daa90109804cbe202edfe9de8e76c361d8d'
    && digest(commit) === 'ad6938e32095900608afdb24023a6d68b64ebfc43c6db8366fd775dd736f0662', 'PROFORMA_SOURCE_INPUT_CHANGED');
  const directory = mkdtempSync(join(tmpdir(),'fcos-proforma-index-'));
  const git = (args,input) => execFileSync('git',args,{cwd,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],
    env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_INDEX_FILE:join(directory,'index'),GIT_NO_REPLACE_OBJECTS:'1'}}).trim();
  try {
    git(['read-tree',baseline]);
    git(['apply','--cached','--whitespace=error','-'],patch);
    const tree = git(['write-tree']);
    check(tree === 'ae0c73c9ae32e4b256879f221b63399e45d62b4a'
      && git(['rev-parse',tree+':'+metadata]) === 'a311905dd38e9f7ca28f5f9579f84d80298a7be1'
      && git(['hash-object','-t','commit','--stdin'],commit) === candidate,'PROFORMA_CANDIDATE_CHANGED');
    check(git(['hash-object','-t','commit','-w','--stdin'],commit) === candidate,'PROFORMA_CANDIDATE_CHANGED');
    const actual = git(['diff','--name-only',baseline,candidate,'--',metadata]);
    check(actual === metadata+'/lwc/fcbInvoiceForm/fcbInvoiceForm.js','PROFORMA_METADATA_SCOPE_CHANGED');
    return candidate;
  } finally { rmSync(directory,{recursive:true,force:true}); }
}
