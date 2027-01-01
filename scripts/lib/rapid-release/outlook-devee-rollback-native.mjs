import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { createOutlookPilotNative } from './outlook-devee-pilot-native.mjs';
import { createDeveeRollbackMetadataClient } from './outlook-devee-rollback-metadata.mjs';

export function createDeveeRollbackNative({ cwd, env, command, planHash }) {
  const legacyApex = createOutlookPilotNative({ cwd, commandEnvironment: env, command });
  const metadata = createDeveeRollbackMetadataClient({ command, env, cwd, planHash });
  const target = fcosSalesforceEnvironment('devee');
  async function executeApex(source, diagnostic = () => {}) {
    diagnostic('native-identity', 'started');
    metadata.verifyIdentity();
    diagnostic('native-job-guard', 'started');
    metadata.assertNoDeployments();
    diagnostic('native-apex', 'started');
    return legacyApex.runPilotAccessApex(target, source);
  }
  return {
    ...metadata,
    executeApex,
    assertNoDependencies: metadata.dependencyBatch,
  };
}
