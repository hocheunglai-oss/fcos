import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { requireCondition as check } from './lib/rapid-release/contract.mjs';
import { advanceProtectedDeveeRollback, rollbackOwnerScope, rollbackScopeHash,
  withProtectedDeveeRollbackOwner } from './lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { readDeveeRollbackArchives } from './lib/rapid-release/outlook-devee-rollback-metadata.mjs';
import { readExactDeveeRollbackPdfs, readDeveeRollbackJwt } from './lib/rapid-release/outlook-devee-rollback-inputs.mjs';
import { createDeveeRollbackNative } from './lib/rapid-release/outlook-devee-rollback-native.mjs';
import { createRollbackFixtureOperations } from './lib/rapid-release/outlook-devee-rollback-operations.mjs';

async function main() {
  const [mode, path] = process.argv.slice(2);
  check(process.argv.length === 4 && ['rehearse', 'cleanup'].includes(mode) && isAbsolute(path ?? ''),
    'DEVEE_ROLLBACK_COMMAND_INVALID');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077), 'DEVEE_ROLLBACK_PRIVATE_INPUT_REQUIRED');
  const inputs = JSON.parse(readFileSync(path, 'utf8'));
  const env = { ...process.env };
  check(typeof env.GH_CONFIG_DIR === 'string' && isAbsolute(env.GH_CONFIG_DIR), 'DEVEE_ROLLBACK_PROJECT_CLI_REQUIRED');
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const token = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
    env, timeout: 15000, encoding: 'utf8', stdio: ['ignore','pipe','pipe'],
  }).trim();
  const github = githubClient({ token, candidateSha: rollbackOwnerScope.candidateSha, actions: false });
  const cwd = process.cwd();
  return withProtectedDeveeRollbackOwner({ env, cwd, github, async run(owner) {
    const metadata = createDeveeRollbackNative({ cwd, env });
    metadata.verifyIdentity();
    const archives = readDeveeRollbackArchives(inputs.archives);
    const { journal, assertOwner } = owner;
    const fixtures = createRollbackFixtureOperations({ native: metadata, journal, planHash: rollbackScopeHash,
      assertOwner, historicalCleanup: owner.historicalCleanup });
    const files = mode === 'rehearse' ? readExactDeveeRollbackPdfs(inputs.pdfs) : undefined;
    const jwtCredentials = mode === 'rehearse' ? readDeveeRollbackJwt(inputs.jwt) : undefined;
    return advanceProtectedDeveeRollback({ mode, owner, metadata, fixtures, archives, files, jwtCredentials });
  } });
}

main().then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^[A-Z0-9_]+$/u.test(code ?? '') ? code : 'DEVEE_PROTECTED_ROLLBACK_REFUSED');
  process.exitCode = 1;
});
