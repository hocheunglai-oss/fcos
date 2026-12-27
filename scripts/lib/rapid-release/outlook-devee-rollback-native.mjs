import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { createOutlookPilotNative } from './outlook-devee-pilot-native.mjs';
import { createDeveeRollbackMetadataClient } from './outlook-devee-rollback-metadata.mjs';

export function createDeveeRollbackNative({ cwd, env, command, planHash }) {
  const legacyApex = createOutlookPilotNative({ cwd, commandEnvironment: env, command });
  const metadata = createDeveeRollbackMetadataClient({ command, env, cwd, planHash });
  const target = fcosSalesforceEnvironment('devee');
  async function executeApex(source) {
    metadata.verifyIdentity();
    metadata.assertNoDeployments();
    return legacyApex.runPilotAccessApex(target, source);
  }
  return {
    ...metadata,
    executeApex,
    assertNoDependencies: metadata.dependencyBatch,
  };
}
