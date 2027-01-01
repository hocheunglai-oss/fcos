import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { createOutlookPilotNative } from './outlook-devee-pilot-native.mjs';
import { createDeveeRollbackMetadataClient } from './outlook-devee-rollback-metadata.mjs';

export function createDeveeRollbackNative({ cwd, env, command, planHash }) {
  const legacyApex = createOutlookPilotNative({ cwd, commandEnvironment: env, command });
  const metadata = createDeveeRollbackMetadataClient({ command, env, cwd, planHash });
  const target = fcosSalesforceEnvironment('devee');
  async function prepareApex(source) {
    metadata.verifyIdentity();
    metadata.assertNoDeployments();
    return legacyApex.preparePilotAccessApex(target, source);
  }
  async function executeApex(source, diagnostic = () => {}, prepared) {
    diagnostic('native-identity', 'started');
    metadata.verifyIdentity();
    diagnostic('native-job-guard', 'started');
    metadata.assertNoDeployments();
    diagnostic('native-apex', 'started');
    return prepared ? prepared.submit() : legacyApex.runPilotAccessApex(target, source);
  }
  return {
    ...metadata,
    prepareApex,
    executeApex,
    assertNoDependencies: metadata.dependencyBatch,
  };
}
