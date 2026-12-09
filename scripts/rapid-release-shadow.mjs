import { readFileSync } from 'node:fs';
import { assessReleaseLane } from './lib/rapid-release/release-lane-scope.mjs';
import { bindComponentValidation } from './lib/rapid-release/salesforce-component-validation.mjs';
import { git, isSha, requireCondition, targets } from './lib/rapid-release/contract.mjs';

const [predecessor, candidate, ...extra] = process.argv.slice(2);
if (predecessor === '--salesforce-validation') {
  requireCondition(candidate && extra.length === 0, 'RELEASE_SCOPE_VALIDATION_EVIDENCE_REQUIRED');
  const { intent, observedEnvironment, report } = JSON.parse(readFileSync(candidate, 'utf8'));
  console.log(JSON.stringify({ mode: 'shadow', validation: bindComponentValidation({ intent, observedEnvironment, report }) }));
} else {
  console.log(JSON.stringify(readScope(predecessor, candidate, extra)));
}

function readScope(predecessor, candidate, extra) {
  requireCondition(extra.length === 0 && isSha(predecessor) && isSha(candidate), 'RELEASE_SCOPE_FULL_COMMITS_REQUIRED');
  const cwd = process.cwd();
  const { repository } = targets();
  const origin = git(cwd, ['remote', 'get-url', 'origin']);
  requireCondition([`https://github.com/${repository}`, `https://github.com/${repository}.git`, `git@github.com:${repository}.git`].includes(origin),
    'SOURCE_REPOSITORY_MISMATCH');
  for (const sha of [predecessor, candidate]) {
    requireCondition(git(cwd, ['cat-file', '-t', sha]) === 'commit', 'RELEASE_SCOPE_SOURCE_INVALID');
  }
  const raw = git(cwd, ['diff', '--name-status', '-z', '--no-renames', predecessor, candidate, '--']);
  const fields = raw.split('\0');
  requireCondition(fields.pop() === '' && fields.length % 2 === 0, 'RELEASE_SCOPE_GIT_DIFF_INVALID');
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) changes.push({ status: fields[i], path: fields[i + 1] });
  return assessReleaseLane({ predecessor, candidate, changes });
}
