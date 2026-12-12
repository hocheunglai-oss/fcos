import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { digest, requireCondition } from './contract.mjs';

const bundle = 'fcbStemExtraCosts';
const files = ['.css', '.html', '.js', '.js-meta.xml'].map(ext => bundle + ext);
const query = "SELECT FilePath,Source FROM LightningComponentResource WHERE LightningComponentBundle.DeveloperName='fcbStemExtraCosts'";

export function verifyStemFixedBundleResources(records, readExpected) {
  requireCondition(Array.isArray(records) && records.length === files.length, 'STEM_FIXED_NATIVE_BUNDLE_INCOMPLETE');
  const byFile = new Map(records.map(row => [basename(row.FilePath || ''), row.Source]));
  requireCondition(byFile.size === files.length, 'STEM_FIXED_NATIVE_BUNDLE_INCOMPLETE');
  return digest(files.map(file => {
    const expected = readExpected(file), observed = byFile.get(file);
    // Tooling API sometimes omits the final LF of an LWC resource.
    requireCondition(typeof observed === 'string' && (expected === observed || expected === observed + '\n'),
      'STEM_FIXED_NATIVE_BUNDLE_DIFFERS');
    return { file, sourceDigest: digest(expected) };
  }));
}

export function verifyStemFixedBundle({ environment, sourceRoot, commandEnvironment }) {
  const output = spawnSync('sf', ['data', 'query', '--target-org', environment.alias,
    '--use-tooling-api', '--query', query, '--json'], {
    env: commandEnvironment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 40_000, maxBuffer: 2 * 1024 * 1024,
  });
  requireCondition(output.status === 0, 'STEM_FIXED_NATIVE_BUNDLE_QUERY_FAILED');
  const response = JSON.parse(output.stdout);
  requireCondition(response.status === 0 && response.result?.done === true
    && response.result?.totalSize === files.length, 'STEM_FIXED_NATIVE_BUNDLE_INCOMPLETE');
  return verifyStemFixedBundleResources(response.result.records,
    file => readFileSync(join(sourceRoot, 'lwc', bundle, file), 'utf8'));
}
