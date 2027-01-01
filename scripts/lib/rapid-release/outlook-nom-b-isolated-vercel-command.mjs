import { createHash, createPublicKey } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { isolatedNomBHostPlan, rollbackHostKind } from './outlook-nom-b-isolated-host-provision.mjs';
import { deveeRollbackPrincipal } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { nomBProbePath } from './outlook-nom-b-isolated-jwt-host.mjs';

const functionDirectory = 'functions/' + nomBProbePath.slice(1) + '.func/';
const expectedFiles = ['config.json', ...['.vc-config.json', 'index.cjs', 'worker.cjs'].map(name => functionDirectory + name)];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function regularFiles(directory, root = directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    check(entry.isDirectory() || entry.isFile(), 'NOM_B_HOST_ARTIFACT_NONREGULAR');
    return entry.isDirectory() ? regularFiles(path, root) : [relative(root, path)];
  });
}

export function verifyIsolatedNomBArtifact({ directory, plan }) {
  const { purpose } = isolatedNomBHostPlan(plan);
  check(isAbsolute(directory), 'NOM_B_HOST_ARTIFACT_DIRECTORY_INVALID');
  const receiptFile = join(directory, 'build-receipt.json');
  const vercelDirectory = join(directory, '.vercel');
  const root = join(vercelDirectory, 'output');
  check([directory, vercelDirectory, root].every(path => lstatSync(path).isDirectory())
    && lstatSync(receiptFile).isFile(), 'NOM_B_HOST_ARTIFACT_NONREGULAR');
  const receipt = JSON.parse(readFileSync(receiptFile));
  check(receipt.purpose === purpose && receipt.path === nomBProbePath
    && receipt.productionAlias === false && receipt.artifactDigest === plan.artifactDigest
    && receipt.sourceDigest === plan.sourceDigest && Array.isArray(receipt.artifactFiles),
  'NOM_B_HOST_ARTIFACT_BINDING_CHANGED');
  check(digest(regularFiles(root).sort()) === digest(expectedFiles.slice().sort()), 'NOM_B_HOST_ARTIFACT_FILES_CHANGED');
  const observed = expectedFiles.map(name => [name, hash(readFileSync(join(root, name)))]);
  check(digest(observed) === digest(receipt.artifactFiles)
    && hash(JSON.stringify(observed) + '\n') === plan.artifactDigest, 'NOM_B_HOST_ARTIFACT_BYTES_CHANGED');
  return observed;
}

export function isolatedNomBStoreArgs({ plan, name }) {
  const expected = isolatedNomBHostPlan(plan);
  check(plan.kind !== rollbackHostKind && name === expected.storeName, 'NOM_B_HOST_STORE_NAME_CHANGED');
  return ['blob', 'create-store', name, '--access', 'private', '--environment', 'production', '--yes',
    '--scope', targets().team, '--no-color'];
}

export function isolatedNomBDeploymentArgs({ directory, plan, store, operationId, signerPublicKey, nominationPrefix }) {
  const { planHash } = isolatedNomBHostPlan(plan);
  verifyIsolatedNomBArtifact({ directory, plan });
  const rollback = plan.kind === rollbackHostKind;
  check(operationId === digest({ action: 'protected-host', planHash }) && isDigest(plan.signerDigest)
    && /^store_[A-Za-z0-9]+$/u.test(store) && (!rollback || store === plan.claimStore) && nominationPrefix === plan.nominationPrefix
    && typeof signerPublicKey === 'string' && signerPublicKey.length <= 1024
    && signerPublicKey.startsWith('-----BEGIN PUBLIC KEY-----\n'), 'NOM_B_HOST_DEPLOY_ARGUMENTS_INVALID');
  const publicKey = createPublicKey(signerPublicKey);
  check(publicKey.asymmetricKeyType === 'ed25519' && hash(publicKey.export({ format: 'der', type: 'spki' })) === plan.signerDigest,
    'NOM_B_HOST_DEPLOY_SIGNER_CHANGED');
  const rollbackArgs = rollback ? ['--meta', 'fcosNomBProbeRollbackReview=' + plan.rollbackReviewDigest,
    '--env', 'FCOS_NOM_B_ROLLBACK_REVIEW_DIGEST=' + plan.rollbackReviewDigest] : [];
  const deveeArgs = plan.salesforceEnvironment === 'devee' ? [
    '--meta', 'fcosNomBProbeRollbackEnvironment=devee',
    '--env', 'FCOS_NOM_B_ROLLBACK_ENVIRONMENT=devee',
    '--env', 'FCOS_NOM_B_DEVEE_SALESFORCE_USER_ID=' + deveeRollbackPrincipal.actor,
    '--env', 'FCOS_NOM_B_DEVEE_SALESFORCE_USERNAME=' + deveeRollbackPrincipal.username,
  ] : [];
  return ['deploy', '--prebuilt', '--prod', '--skip-domain', '--yes', '--no-wait', '--cwd', directory,
    '--scope', targets().team, '--no-color',
    '--meta', 'fcosNomBProbeOperation=' + operationId,
    '--meta', 'fcosNomBProbePlan=' + planHash,
    '--meta', 'fcosNomBProbeArtifact=' + plan.artifactDigest,
    '--meta', 'fcosNomBProbeSource=' + plan.sourceDigest,
    '--meta', 'fcosNomBProbeStore=' + store,
    '--meta', 'fcosNomBProbeQualification=' + plan.qualificationDigest,
    '--meta', 'fcosNomBProbeSigner=' + plan.signerDigest,
    '--meta', 'fcosNomBProbeFiling=off',
    '--env', 'FCOS_ENABLE_NOMINATION_FILING=false',
    '--env', 'FCOS_NOM_B_PROBE_LIVE_DEPLOYMENT=' + plan.liveDeployment,
    '--env', 'FCOS_NOM_B_PROBE_QUALIFICATION_DIGEST=' + plan.qualificationDigest,
    '--env', 'FCOS_NOM_B_PROBE_PRIVATE_STORE_ID=' + store,
    '--env', 'FCOS_NOM_B_PROBE_NOMINATION_PREFIX=' + nominationPrefix,
    '--env', 'FCOS_NOM_B_PROBE_PUBLIC_KEY=' + signerPublicKey, ...rollbackArgs, ...deveeArgs];
}
