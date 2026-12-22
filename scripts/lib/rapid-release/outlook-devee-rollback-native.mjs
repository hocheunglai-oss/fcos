import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requireCondition as check } from './contract.mjs';
import { createOutlookPilotNative } from './outlook-devee-pilot-native.mjs';
import { createDeveeRollbackMetadataClient } from './outlook-devee-rollback-metadata.mjs';

export function createDeveeRollbackNative({ cwd, env, command }) {
  const legacyApex = createOutlookPilotNative({ cwd, commandEnvironment: env, command });
  const metadata = createDeveeRollbackMetadataClient({ command, env, cwd });
  const target = fcosSalesforceEnvironment('devee');
  async function executeApex(source) {
    metadata.verifyIdentity();
    metadata.assertNoDeployments();
    return legacyApex.runPilotAccessApex(target, source);
  }
  return {
    ...metadata,
    executeApex,
    async assertNoDependencies(queries) {
      const unique = [...new Set(queries)];
      for (let offset = 0; offset < unique.length; offset += 35) {
        const lines = unique.slice(offset, offset + 35).map(query => {
          check(/^SELECT Id FROM [A-Za-z0-9_]+ WHERE [A-Za-z0-9_]+ IN \('[A-Za-z0-9]{18}'(?:,'[A-Za-z0-9]{18}')*\)(?: AND Id NOT IN \('[A-Za-z0-9]{18}'(?:,'[A-Za-z0-9]{18}')*\))? LIMIT 1$/u.test(query), 'DEVEE_ROLLBACK_DEPENDENCY_QUERY_INVALID');
          const literal = query.replaceAll("'", "\\'");
          return `System.assert(Database.query('${literal}').isEmpty());`;
        });
        const source = `System.assertEquals(Id.valueOf('${target.orgId}'), Id.valueOf(UserInfo.getOrganizationId()));
System.assertEquals('${target.username}', UserInfo.getUserName());
System.assert([SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);
${lines.join('\n')}`;
        check(await executeApex(source) === 'committed', 'DEVEE_ROLLBACK_DEPENDENCY_READBACK_REFUSED');
      }
    },
  };
}
