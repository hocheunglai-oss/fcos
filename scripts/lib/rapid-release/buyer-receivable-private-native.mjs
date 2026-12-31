import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { buyerReceivableMirrorPins as mirror } from './buyer-receivable-private-mirror-overlay.mjs';
import { normalizeRoutineSalesforceReport } from './salesforce-native-report-proof.mjs';

export const receivablePackage = Object.freeze({
  archive: '9da58541b6ee05a14c6edeb10aa5209ed711ff6a8512ce60bf23c53d31cf723e',
  before: 'f816b7127a4891cc8012fe7eef298b2ec17c74fcde522392152605805dd0fb2f',
  after: '424760037d9d9d1e37fe3aa0fa48d123568c8f3d3fc911f68e6a1c3a1b9c2115',
  originalCheck: '0AfHF000007TkTF0A0',
  originalSubmittedAt: '2026-12-31T05:20:46.448Z',
  components: Object.freeze(['ApexClass:StemProcessingController', 'ApexClass:StemProcessingControllerTest',
    'LightningComponentBundle:fcbStemPayment']),
  testPlan: Object.freeze({ level:'RunSpecifiedTests', tests:Object.freeze(['StemProcessingControllerTest']), minimumTests:26 }),
});
const pin = receivablePackage;
const jobId = /^0Af[A-Za-z0-9]{15}$/u;
const project = { packageDirectories:[{ path:'force-app', default:true }], namespace:'', sourceApiVersion:'64.0' };
export const receivableInventoryDigest = read => digest(Object.fromEntries(
  mirror.members.map(name => [name, digest(read(name).toString('utf8').replace(/\r\n/g,'\n').replace(/\n$/u,''))]),
));

export function preparePrivateReceivableArchive(encoded, directory, run = execFileSync) {
  check(typeof encoded === 'string' && encoded.length < 40_000
    && /^[a-zA-Z0-9+/]+={0,2}$/u.test(encoded), 'BUYER_RECEIVABLE_ARCHIVE_REQUIRED');
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.toString('base64') === encoded && digest(bytes) === pin.archive, 'BUYER_RECEIVABLE_ARCHIVE_CHANGED');
  const archive = join(directory, 'reviewed.zip');
  try { writeFileSync(archive, bytes, { mode:0o600, flag:'wx' }); }
  finally { bytes.fill(0); }
  const unzip = args => run('unzip', args, { timeout:15000, maxBuffer:1<<20, stdio:['ignore','pipe','pipe'] });
  const paths = unzip(['-Z1',archive]).toString().trim().split('\n').sort();
  check(JSON.stringify(paths) === JSON.stringify([...mirror.members,'package.xml'].sort()), 'BUYER_RECEIVABLE_ARCHIVE_SCOPE_CHANGED');
  const candidateRoot = join(directory,'reviewed-components');
  mkdirSync(candidateRoot, {mode:0o700});
  for (const name of mirror.members) {
    const content = unzip(['-p',archive,name]);
    const parts = name.split('/');
    mkdirSync(join(candidateRoot,...parts.slice(0,-1)),{recursive:true,mode:0o700});
    writeFileSync(join(candidateRoot,name),content,{mode:0o600,flag:'wx'});
  }
  check(receivableInventoryDigest(name=>readFileSync(join(candidateRoot,name))) === pin.after, 'BUYER_RECEIVABLE_PACKAGE_CHANGED');
  return { archive, candidateRoot };
}

export function createPrivateReceivableNative({ directory, cwd, auth, archive, stages, run = execFileSync }) {
  const assertTarget = org => {
    const known = fcosSalesforceEnvironment(org.key);
    check(stages.includes(org.key) && known?.orgId === org.orgId && known.alias === org.alias
      && known.username === org.username && known.instanceUrl === org.instanceUrl && known.isSandbox === org.isSandbox,
    'BUYER_RECEIVABLE_NATIVE_TARGET_CHANGED');
  };
  const call = (org,args,{projectPath=cwd,timeout=50000,report=false}={})=>{
    assertTarget(org);
    let output;
    try {
      output=run('sf',[...args,'--target-org',org.alias,'--json'],{
        cwd:projectPath,env:auth,encoding:'utf8',timeout,maxBuffer:8<<20,stdio:['ignore','pipe','pipe'],
      });
    } catch(error) {
      check(report && typeof error.stdout === 'string','BUYER_RECEIVABLE_NATIVE_COMMAND_REFUSED');
      output=error.stdout;
    }
    const parsed=JSON.parse(output);
    check((report || parsed.status===0) && parsed.result,'BUYER_RECEIVABLE_NATIVE_COMMAND_REFUSED');
    return parsed.result;
  };
  const query = (org,soql,tooling=false) => {
    const r=call(org,['data','query',...(tooling?['--use-tooling-api']:[]),'--query',soql]);
    check(r.done===true && r.totalSize===r.records?.length,'BUYER_RECEIVABLE_NATIVE_QUERY_INCOMPLETE');
    return r.records;
  };
  const verifyIdentity = org => {
    const r=call(org,['org','display']);
    check(r.id===org.orgId && r.instanceUrl===org.instanceUrl && r.username===org.username,'BUYER_RECEIVABLE_NATIVE_IDENTITY_CHANGED');
    const organizations=query(org,'SELECT Id, IsSandbox FROM Organization LIMIT 2');
    check(organizations.length===1 && organizations[0].Id===org.orgId && organizations[0].IsSandbox===org.isSandbox,
      'BUYER_RECEIVABLE_NATIVE_IDENTITY_CHANGED');
  };
  const readReport = (org,id) => {
    check(jobId.test(id ?? ''), 'BUYER_RECEIVABLE_JOB_INVALID');
    const r=normalizeRoutineSalesforceReport(call(org,['project','deploy','report','--job-id',id],{report:true}));
    check(r.id===id,'BUYER_RECEIVABLE_JOB_CHANGED');
    return r;
  };
  const assertArchive = () => check(typeof archive==='string' && lstatSync(archive).isFile()
    && digest(readFileSync(archive))===pin.archive,'BUYER_RECEIVABLE_PACKAGE_NOT_ADMITTED');
  function assertQuiet(org) {
    check(query(org,"SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 1",true).length===0,
        'BUYER_RECEIVABLE_DEPLOYMENT_ALREADY_ACTIVE');
  }
  return {
    verifyIdentity,
    assertQuiet,
    readInventory(org) {
      verifyIdentity(org);
      const temp=mkdtempSync(join(directory,'native-'));
      try {
        mkdirSync(join(temp,'force-app'), {mode:0o700});
        writeFileSync(join(temp,'sfdx-project.json'),JSON.stringify(project),{mode:0o600,flag:'wx'});
        const result=call(org,['project','retrieve','start',...pin.components.flatMap(name=>['--metadata',name]),
          '--target-metadata-dir','retrieved','--unzip','--wait','3'],{projectPath:temp,timeout:200000});
        check(result.done===true && result.success===true && result.status==='Succeeded','BUYER_RECEIVABLE_RETRIEVAL_FAILED');
        const paths=readdirSync(join(temp,'retrieved'),{recursive:true,withFileTypes:true});
        const files=paths.filter(entry=>!entry.isDirectory());
        check(files.length===8 && files.every(entry=>entry.isFile()),'BUYER_RECEIVABLE_RETRIEVAL_SCOPE_CHANGED');
        const manifest=files.filter(entry=>entry.name==='package.xml');
        check(manifest.length===1 && /\/retrieved(?:\/unpackaged){1,2}$/u.test(manifest[0].parentPath),
          'BUYER_RECEIVABLE_RETRIEVAL_SCOPE_CHANGED');
        const base=manifest[0].parentPath;
        const inventory=receivableInventoryDigest(name=>{
          const file=join(base,name);
          check(lstatSync(file).isFile(),'BUYER_RECEIVABLE_RETRIEVAL_SCOPE_CHANGED');
          return readFileSync(file);
        });
        verifyIdentity(org);
        return inventory;
      } finally {
        rmSync(temp,{recursive:true,force:true});
      }
    },
    prepareValidation(org) {
      assertArchive();
      return {packageSha256:pin.archive,submit:()=>{
        assertArchive();
        assertQuiet(org);
        return call(org,['project','deploy','start','--metadata-dir',archive,
          '--single-package','--api-version','64.0','--dry-run','--test-level','RunSpecifiedTests','--tests',
          ...pin.testPlan.tests,'--async']);
      }};
    },
    deploy(org,id) {
      assertArchive();
      check(jobId.test(id ?? ''),'BUYER_RECEIVABLE_PACKAGE_NOT_ADMITTED');
      assertQuiet(org);
      return call(org,['project','deploy','quick','--job-id',id,'--async']);
    },
    readReport,
    async report(org,id) {
      for(let i=0;i<105;i++){
        const current=readReport(org,id);
        if(current.done===true) return current;
        await new Promise(resolve=>setTimeout(resolve,6000));
      }
      throw Error('BUYER_RECEIVABLE_ORIGINAL_JOB_REQUIRES_READBACK');
    },
  };
}
