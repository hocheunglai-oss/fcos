import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';
import { readReviewedInventory } from '../salesforce-reviewed-release.mjs';

export const candidateSha = 'a099f53aa5468fc9733af8d3ce106c7f7c64d542';
export const mirrorHead = 'c981cd47772be88beecdbdc091b637f2092e648c';
export const candidateTree = '2e0419bca17410f6930652c008a9d372cb31c7eb';
const metadata = 'force-app/main/default';
const classes = ['FcosBuyerInvoiceForeignV2Fixtures','FcosBuyerInvoicePdfV2','FcosBuyerInvoiceValuationV2','FcosBuyerInvoiceValuationV2Test','FcosNativeEntryIntegrationTest','FcosNativeInvoiceController','FcosNativeInvoiceControllerTest','FcosSupplierInvoiceValuationV2Test','FcosTradeDocumentValuationV2','FcosTradeProformaService','InvoiceController'];
const bundle = ['fcbInvoiceForm.html','fcbInvoiceForm.js','fcbInvoiceForm.js-meta.xml','invoicePaymentTerms.js','invoiceVesselText.js'];
export const components = [ ...classes.map(name => ({id:`ApexClass:${name}`, files:[`classes/${name}.cls`,`classes/${name}.cls-meta.xml`]})), {id:'ApexPage:FcosBuyerProforma',files:['pages/FcosBuyerProforma.page','pages/FcosBuyerProforma.page-meta.xml']}, {id:'PermissionSet:Fcos_Trading_FX_Access',files:['permissionsets/Fcos_Trading_FX_Access.permissionset-meta.xml']}, {id:'LightningComponentBundle:fcbInvoiceForm',files:bundle.map(f=>`lwc/fcbInvoiceForm/${f}`)} ];
const paths = components.flatMap(c=>c.files);
const delta = ['classes/FcosBuyerInvoiceForeignV2Fixtures.cls','classes/FcosBuyerInvoicePdfV2.cls','classes/FcosBuyerInvoiceValuationV2.cls','classes/FcosBuyerInvoiceValuationV2Test.cls','classes/FcosNativeEntryIntegrationTest.cls','classes/FcosNativeInvoiceController.cls','classes/FcosNativeInvoiceControllerTest.cls','classes/FcosSupplierInvoiceValuationV2Test.cls','classes/FcosTradeDocumentValuationV2.cls','classes/FcosTradeProformaService.cls','classes/InvoiceController.cls','lwc/fcbInvoiceForm/fcbInvoiceForm.js','pages/FcosBuyerProforma.page','pages/FcosBuyerProforma.page-meta.xml','permissionsets/Fcos_Trading_FX_Access.permissionset-meta.xml'].sort();
export const nativeDrift = Object.freeze({'classes/StemTriggerHandler.cls': '52c1086aafe1c9765079d73d84c43c1334a437c9775585d6939240e7d8e228e9','triggers/StemTrigger.trigger':'ebeadec555c62c1dda22d8407e6bbc76f95c8858fa20e75329cfaa36e0096aee'});
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n${[['ApexClass',classes],['ApexPage',['FcosBuyerProforma']],['PermissionSet',['Fcos_Trading_FX_Access']],['LightningComponentBundle',['fcbInvoiceForm']]].map(([type,names])=>`    <types>\n${names.map(n=>`        <members>${n}</members>\n`).join('')}        <name>${type}</name>\n    </types>\n`).join('')}    <version>67.0</version>\n</Package>\n`;
export const sourceFingerprint = digest({candidateSha,mirrorHead,candidateTree,components,delta,nativeDrift,manifestSha256:digest(Buffer.from(xml))});

// mirrorTreeFile is the immutable, complete GitHub tree observation, not a live mirror proof.
// The caller must independently refresh the remote head and verify the complete owned inventory.
export function prepareProformaPdfPromotionSource({cwd, directory, mirrorTreeFile, mirrorCwd = cwd}) {
  const tree = JSON.parse(readFileSync(mirrorTreeFile, 'utf8'));
  check(digest(tree)==='94a6e7b8de060dd6627897ae0d3b210f67a1c2a160c77e971f3ff3b4121b3125','PROFORMA_PDF_MIRROR_EVIDENCE_CHANGED');
  check(tree.sha===mirrorHead && tree.truncated===false && Array.isArray(tree.tree),'PROFORMA_PDF_MIRROR_EVIDENCE_INVALID');
  const git = (args,opts={})=>execFileSync('git',args,{cwd,env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_NO_REPLACE_OBJECTS:'1'},maxBuffer:64*1024*1024,...opts});
  check(git(['rev-parse',`${candidateSha}:${metadata}`],{encoding:'utf8'}).trim()===candidateTree,'PROFORMA_PDF_SOURCE_CHANGED');
  const entries = git(['ls-tree','-r','-z',candidateSha,'--',metadata],{encoding:'utf8'}).split('\0').filter(Boolean).map(row=>{const m=/^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(row); check(m && m[2].startsWith(`${metadata}/`),'PROFORMA_PDF_TREE_INVALID'); return [m[2].slice(metadata.length+1),m[1]];});
  check(entries.length===1228,'PROFORMA_PDF_TREE_INCOMPLETE');
  const mirror = new Map(tree.tree.filter(x=>x.type==='blob' && x.path.startsWith('src/')).map(x=>[x.path.slice(4),x.sha]));
  const differences = entries.filter(([path,sha])=>mirror.get(path)!==sha).map(([path])=>path).sort();
  check(JSON.stringify(differences)===JSON.stringify(delta),'PROFORMA_PDF_MIRROR_DELTA_CHANGED');
  check(paths.length===30 && new Set(paths).size===30 && Object.keys(nativeDrift).every(p=>!paths.includes(p)),'PROFORMA_PDF_SCOPE_INVALID');
  mkdirSync(directory,{recursive:false});
  const archive = git(['archive',candidateSha,metadata]);
  const post = join(directory,'post'); mkdirSync(post); execFileSync('tar',['-xf','-','-C',post],{input:archive,maxBuffer:64*1024*1024});
  const postRoot=join(post,metadata), pre=join(directory,'pre'); cpSync(post,pre,{recursive:true,errorOnExist:true});
  const preRoot=join(pre,metadata);
  for (const path of delta) {
    const sha=mirror.get(path);
    if (!sha) { check(path.startsWith('pages/FcosBuyerProforma.page'), 'PROFORMA_PDF_MIRROR_BLOB_MISSING'); rmSync(join(preRoot,path)); continue; }
    const bytes=git(['cat-file','blob',sha],{cwd:mirrorCwd});
    check(git(['hash-object','--stdin'],{input:bytes,encoding:'utf8'}).trim()===sha,'PROFORMA_PDF_MIRROR_BLOB_CHANGED');
    writeFileSync(join(preRoot,path),bytes);
  }
  const packageDir=join(directory,'package'), packageRoot=join(packageDir,metadata);
  for (const path of paths) {const dest=join(packageRoot,path); mkdirSync(dirname(dest),{recursive:true}); cpSync(join(postRoot,path),dest,{errorOnExist:true});}
  writeFileSync(join(packageDir,'package.xml'),xml,{flag:'wx'});
  writeFileSync(join(packageDir,'sfdx-project.json'),JSON.stringify({packageDirectories:[{path:'force-app',default:true}],namespace:'',sourceApiVersion:'67.0'}),{flag:'wx'});
  const preInventory=readReviewedInventory(preRoot), postInventory=readReviewedInventory(postRoot), finalInventory=readReviewedInventory(packageRoot);
  check(Object.keys(finalInventory.files).length===paths.length,'PROFORMA_PDF_PACKAGE_INVALID');
  return {candidateSha,mirrorHead,candidateTree,sourceFingerprint,preRoot,postRoot,preInventory,postInventory,nativeDrift,plan:{cwd:packageDir,manifestPath:'package.xml',manifest:components.map(c=>c.id),review:{components},binding:{manifestSha256:digest(Buffer.from(xml))},finalInventory}};
}
