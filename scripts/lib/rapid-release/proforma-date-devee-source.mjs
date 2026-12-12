import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { readReviewedInventory } from '../salesforce-reviewed-release.mjs';

export const liveSha = 'aa715cdab5fedd6d9db501d2b0f00b8ca9dca393';
export const candidateSha = 'a099f53aa5468fc9733af8d3ce106c7f7c64d542';
const metadata = 'force-app/main/default';
const bundle = 'fcbInvoiceForm';
const names = ['fcbInvoiceForm.html','fcbInvoiceForm.js','fcbInvoiceForm.js-meta.xml','invoicePaymentTerms.js','invoiceVesselText.js'];
const paths = names.map(name => `lwc/${bundle}/${name}`);
const pre = ['5b3ae4bd6bc44b3531b3d485935ed349dd504a8e5ae0ab5420b9ba407b59e0a5','8308a62756a6f3dc3458279fd9d874d44a32899c353cf457c9c95a93611afe30','5b0642735826002bc0c0309154622d3b16108678798c8d432ff61570bc04ee75','a7b7c4efd7da3c27f35a4f1dcc0a5fb51ef74d4fc4bd43594e8d00205895d8b2','5dbb24562915013a793b45a64fbc979c9db45f587b0357a1ea70c22e13fd05e2'];
const post = [pre[0],'6b719e82dc38bbb71460a2810f8fe9ed0d110498162ca9b53f2423d0f4da6a00',...pre.slice(2)];
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n    <types>\n        <members>fcbInvoiceForm</members>\n        <name>LightningComponentBundle</name>\n    </types>\n    <version>67.0</version>\n</Package>\n`;
const testPlan = { level: 'RunSpecifiedTests', tests: ['FcosBuyerInvoiceValuationV2Test'], minimumTests: 6 };
const member = 'LightningComponentBundle:fcbInvoiceForm';
export const planFingerprint = digest({liveSha,candidateSha,paths,pre,post,xml,testPlan,member});
const inputs = new URL('../../../config/proforma-date-devee/', import.meta.url);
// Salesforce Tooling may omit one final LF. All other bytes are significant.
const normalized = text => text.replace(/\r\n/g, '\n').replace(/\n$/, '');

export function verifyProformaDateBundle(resources, phase) {
  check(phase === 'pre' || phase === 'post', 'PROFORMA_DATE_PHASE_INVALID');
  check(Array.isArray(resources) && resources.length === names.length, 'PROFORMA_DATE_BUNDLE_INCOMPLETE');
  const records = new Map();
  for (const row of resources) {
    const file = basename(row?.FilePath || '');
    check(names.includes(file) && !records.has(file) && typeof row.Source === 'string', 'PROFORMA_DATE_BUNDLE_INCOMPLETE');
    records.set(file, row.Source);
  }
  const expected = phase === 'pre' ? pre : post;
  const entries = names.map((file, index) => {
    const sourceDigest = digest(normalized(records.get(file)));
    check(sourceDigest === expected[index], 'PROFORMA_DATE_BUNDLE_DIFFERS');
    return { file, sourceDigest };
  });
  return digest(entries);
}

export function prepareProformaDateSource({cwd, directory}) {
  const patch = readFileSync(new URL('candidate.patch', inputs));
  const commit = readFileSync(new URL('candidate.commit', inputs));
  check(digest(patch) === '88bb743f45cb4f65546911cf3faafecbc1d3491b7eb3d1a19571825a0b80811d'
    && digest(commit) === 'eaf0b8982053e56fe55cb60b237829c68fa11c6d51903a11332deac2a4464d24', 'PROFORMA_DATE_SOURCE_INPUT_CHANGED');
  const temp = mkdtempSync(join(tmpdir(), 'fcos-proforma-date-index-'));
  const git = (args,input) => execFileSync('git',args,{cwd,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],maxBuffer:32*1024*1024,
    env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_INDEX_FILE:join(temp,'index'),GIT_NO_REPLACE_OBJECTS:'1'}}).trim();
  try {
    check(git(['rev-parse','--verify',`${liveSha}^{commit}`]) === liveSha && git(['hash-object','-t','commit','--stdin'],commit) === candidateSha, 'PROFORMA_DATE_SOURCE_COMMIT_CHANGED');
    git(['read-tree',liveSha]);
    git(['apply','--cached','--unidiff-zero','--whitespace=error','-'],patch);
    const tree = git(['write-tree']);
    check(tree === 'd1f5fbe8140a5cdd5656f3bcc7e82655308cd775' && git(['rev-parse',`${tree}:${metadata}`]) === '2e0419bca17410f6930652c008a9d372cb31c7eb', 'PROFORMA_DATE_SOURCE_TREE_CHANGED');
    check(git(['hash-object','-t','commit','-w','--stdin'],commit) === candidateSha, 'PROFORMA_DATE_SOURCE_COMMIT_CHANGED');
    const root = join(directory,metadata);
    mkdirSync(join(root,'lwc',bundle),{recursive:true});
    const resources = names.map(file => {
      const bytes = execFileSync('git',['show',`${candidateSha}:${metadata}/lwc/${bundle}/${file}`],{cwd,env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_NO_REPLACE_OBJECTS:'1'},maxBuffer:4*1024*1024});
      check(!bytes.includes(Buffer.from('\r')) && Buffer.from(bytes.toString('utf8')).equals(bytes), 'PROFORMA_DATE_SOURCE_ENCODING_CHANGED');
      writeFileSync(join(root,'lwc',bundle,file),bytes,{flag:'wx'});
      return {FilePath:file,Source:bytes.toString('utf8')};
    });
    verifyProformaDateBundle(resources,'post');
    writeFileSync(join(directory,'package.xml'),xml,{flag:'wx'});
    writeFileSync(join(directory,'sfdx-project.json'),JSON.stringify({packageDirectories:[{path:'force-app',default:true}],namespace:'',sourceApiVersion:'67.0'}),{flag:'wx'});
    const finalInventory = readReviewedInventory(root);
    check(Object.keys(finalInventory.files).length === names.length, 'PROFORMA_DATE_PACKAGE_INVALID');
    const plan = {manifestPath:'package.xml',manifest:[member],review:{components:[{id:member,files:paths}]},binding:{manifestSha256:digest(Buffer.from(xml)),testPlan},finalInventory};
    return {cwd:directory, plan, planFingerprint, candidateSha, liveSha};
  } finally { rmSync(temp,{recursive:true,force:true}); }
}
