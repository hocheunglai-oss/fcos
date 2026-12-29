import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosConnectionIdentifier as pin } from '../config/fcosConnections.js';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { readDeveeRollbackJwt } from './lib/rapid-release/outlook-devee-rollback-inputs.mjs';
import { nomBRevisionDeveeAdmission as scope } from './lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';
import { runNomBRevisionDevee } from './lib/rapid-release/outlook-nom-b-revision-devee-runner.mjs';
import { connectNomBRevisionHost } from './lib/rapid-release/outlook-nom-b-revision-host.mjs';
import { revisionFixtureHashes } from './lib/rapid-release/outlook-devee-rollback-fixture.mjs';

const stop = 'NOM_B_REVISION_LOCAL_INPUT_REFUSED';
const sourceHashes = {
  'protocol.mjs':'5d615781856983c3a231e991a524b9403c06a778950c29ddae8acf6c03fe7d61',
  'operator.mjs':'8a38685171cb6f85b79d76854c695b1faf4563354f0c37b0727851d529659566',
};
const verifierHash = '104528cf09447aa79715a51e613125abba9b6d7ff1923cf29e99a961a3d81bb3';
const pins = {
  body:{name:'NOM B email body.pdf',size:3454,sha256:revisionFixtureHashes[0]},
  attachment:{name:'FCOS-DEVEE-synthetic-NOM-B.pdf',size:618,sha256:revisionFixtureHashes[1]},
};
const invoke = (cmd,args,env) => execFileSync(cmd,args,{env,stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:30_000}).trim();

function readPrivate(path) {
  check(isAbsolute(path ?? ''),stop);
  const stat = lstatSync(path);
  check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 && (stat.mode & 0o077) === 0,stop);
  return readFileSync(path);
}

async function main() {
  const [mode,path] = process.argv.slice(2);
  check(process.argv.length === 4 && ['rehearse','cleanup'].includes(mode),stop);
  const inputs = JSON.parse(readPrivate(path));
  const { lease,pilotUserId,relaySourceDirectory,restorePath,installPath,retirementWitnessPath,retirementVerifierPath } = inputs;
  check(isAbsolute(relaySourceDirectory ?? '') && isAbsolute(retirementVerifierPath ?? ''),stop);
  check(digest(readFileSync(retirementVerifierPath)) === verifierHash,stop);
  for (const [file,sha] of Object.entries(sourceHashes)) {
    check(digest(readPrivate(join(relaySourceDirectory,file))) === sha,stop);
  }
  const [protocol,operator] = await Promise.all(Object.keys(sourceHashes).map(name =>
    import(pathToFileURL(join(relaySourceDirectory,name)))));
  const runtime = providerRuntime('github');
  const sf = providerRuntime('salesforce');
  const v = providerRuntime('vercel');
  const token = invoke(runtime.command,['auth','token','--hostname','github.com'],runtime.env);
  const github = githubClient({token,candidateSha:scope.applicationSha,actions:false});
  const { user,repo } = await github.identity();
  check(user.login === targets().account && user.id === 265701760 && repo.id === 1278654816,stop);
  const userName = pin('supabase','Database release read-only user');
  const credential = invoke('/usr/bin/security',['find-generic-password','-a',userName,
    '-s','com.fcos.rapid-release.readonly.'+pin('supabase','Project ref'),'-w'],process.env);
  const host = pin('supabase','Database session host');
  const url = credential.startsWith('postgresql:') ? credential
    : 'postgresql://'+encodeURIComponent(userName)+':'+encodeURIComponent(credential)+'@'+host+':5432/postgres';
  const env = { GH_CONFIG_DIR:runtime.env.GH_CONFIG_DIR,FCOS_RAPID_DATABASE_URL:url,FCOS_RAPID_DATABASE_CA:inputs.coordinatorCaPath };
  check(isAbsolute(env.FCOS_RAPID_DATABASE_CA ?? ''),stop);
  async function getVercel(path,teamScoped = true) {
    const url = new URL('https://api.vercel.com' + path);
    if (teamScoped) url.searchParams.set('teamId',targets().teamId);
    const result = await fetch(url,{headers:{authorization:'Bearer '+v.env.VERCEL_TOKEN},
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15_000)});
    check(result.ok,'NOM_B_REVISION_VERCEL_READBACK_REFUSED');
    return result.json();
  }
  check((await getVercel('/v2/user',false)).user.username === pin('vercel','Account'),stop);
  async function readSupervisedRetirement(expected) {
    let witness;
    try { witness = JSON.parse(readPrivate(retirementWitnessPath)); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    check(witness.operation === expected.operation && witness.ownerCommit === expected.ownerCommit
      && witness.deploymentId === expected.deploymentId && witness.supervisedIntentDigest === expected.supervisedIntentDigest
      && witness.privateUploadsAbsent === true && witness.operatorRetired === true,stop);
    const observed = JSON.parse(invoke(process.execPath,[retirementVerifierPath],process.env));
    check(observed.microsoftPilotVerified === true && observed.isolatedVercelAliasVerified === true
      && observed.productionFilingDisabled === true && observed.bothPreviewsProtected === true && observed.providerWrites === 0,stop);
    return {...witness,microsoftPilotRestored:true,isolatedVercelAliasRestored:true};
  }
  return runNomBRevisionDevee({
    mode,operator:true,env,cwd:process.cwd(),github,pins,installArchive:readPrivate(installPath),restoreArchive:readPrivate(restorePath),
    authenticateSandbox:async () => ({command:sf.command,env:sf.env}),
    connectExclusiveHost:async ({owner}) => connectNomBRevisionHost({
      owner,github,getVercel,lease,pilotUserId,pins,protocol,operator,readSupervisedRetirement,
      operatorKey:readPrivate(inputs.operatorKeyPath),signer:readDeveeRollbackJwt(inputs.signer),
    }),
  });
}

try {
  const result = await main();
  console.log(JSON.stringify(result));
  if (result.status !== 'passed') process.exitCode = 1;
} catch (error) {
  const code = /^NOM_B_REVISION_[A-Z_]+$/u.test(error?.message) ? error.message : 'NOM_B_REVISION_LOCAL_EXECUTION_REFUSED';
  console.error(code);
  process.exitCode = 1;
}
