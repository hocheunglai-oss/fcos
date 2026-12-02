import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { digest, validateManifest } from './contract.mjs';
import { assertTradeFxRuntimeDeployment, tradeFxRuntimeProfileBinding, TRADE_FX_RUNTIME_PROFILE, usesTradeFxSignedRuntime } from './trade-fx-runtime-profile.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';
import { collectTradeFxCashQueryReadiness } from './trade-fx-cash-runtime-witness.mjs';

const org = fcosSalesforceEnvironment('production');
const idPattern = /^005[a-zA-Z0-9]{15}$/u;

export async function collectTradeFxProductionEntrySettings({ runtimeActorId, env = process.env, cwd = process.cwd(),
  authenticate = authenticateHostedSalesforce, makeSalesforce = cliSalesforceProvider, execute = execFileSync } = {}) {
  const directory = mkdtempSync(join(tmpdir(),'fcos-fx-entry-settings-'));
  try {
    assert.match(runtimeActorId,idPattern);
    const cliEnv = authenticate({ directory, cwd, env, requireMirrorCredential:false, onlyProductionForSigningRead:true });
    const identity = await makeSalesforce({ cwd, commandEnvironment:cliEnv }).verifyIdentity(org);
    assert.equal(identity.instanceUrl, org.instanceUrl);
    // All exact shipping entrypoints consult getOrgDefaults(). A missing org
    // row is disabled. A profile or user override cannot satisfy this check.
    function read(query) {
      const result = JSON.parse(execute('sf',['data','query','--target-org',org.alias,'--query',query,'--json'],
        { cwd, env:cliEnv, encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:25000, maxBuffer:128000 }));
      const data = result.result;
      assert.equal(result.status,0);
      assert.ok(data.done === true && !data.nextRecordsUrl && Array.isArray(data.records));
      assert.ok(data.records.length <= 1 && data.totalSize === data.records.length);
      return data.records;
    }
    const fields = 'SetupOwnerId, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c';
    const defaults = read(`SELECT ${fields} FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId = '${org.orgId}' LIMIT 2`);
    if (defaults.length) {
      const [row] = defaults;
      assert.equal(row.SetupOwnerId,org.orgId);
      assert.equal(row.Valuation_V2_Enabled__c,false);
      assert.equal(row.Valuation_V2_Entry_Enabled__c,false);
    }
    const grantName = 'Fcos_Trading_FX_Reporting_Read';
    const [assignment] = read("SELECT AssigneeId, Assignee.IsActive, PermissionSet.Name FROM PermissionSetAssignment WHERE AssigneeId = '"
      +runtimeActorId+"' AND PermissionSet.Name = '"+grantName+"' LIMIT 2");
    assert.equal(assignment?.AssigneeId,runtimeActorId);
    assert.equal(assignment.Assignee?.IsActive,true);
    assert.equal(assignment.PermissionSet?.Name,grantName);
    return { orgId:org.orgId, valuationEnabled:false, valuationEntryEnabled:false, businessWrites:0,
      reportingGrantVerified:true, reportingActorId:runtimeActorId };
  } catch {
    throw new Error('TRADE_FX_PRODUCTION_ENTRY_SETTINGS_UNVERIFIED');
  } finally {
    rmSync(directory,{ recursive:true, force:true });
  }
}

/** Assemble readiness within the owning protected job using its private application session source. */
export function tradeFxReportingReadinessVerifier({ provider, verifyReleaseAdmission, withApplicationSession, fetchImpl,
  reviewedActorId, readSettings = collectTradeFxProductionEntrySettings, now = () => new Date().toISOString() }) {
  return async function verify({ manifest, manifestHash, phase, staged }) {
    validateManifest(manifest);
    const signed = usesTradeFxSignedRuntime(manifest);
    assert.ok(signed || manifest.runtimeProfile === TRADE_FX_RUNTIME_PROFILE);
    if (signed) assert.equal(tradeFxRuntimeActorHash(reviewedActorId),manifest.reportingActorHash);
    if (phase !== 'reporting-readiness') return verifyReleaseAdmission({ manifest, manifestHash, phase });
    assert.equal(manifestHash,digest(manifest));
    assert.equal(staged.sha,manifest.candidate.sha);
    assert.equal(staged.buildId,manifest.build.buildId);
    assertTradeFxRuntimeDeployment(manifest,staged);
    const verifyAlias = async () => {
      const live = await provider.currentProduction();
      assert.deepEqual([live.id,live.sha],[manifest.previous.deploymentId,manifest.previous.sha]);
    };
    await verifyAlias();
    const { runtimeActorId, query } = signed ? { runtimeActorId:reviewedActorId } : await withApplicationSession({ manifest, manifestHash, staged },
      async ({ session, runtimeActorId }) => {
        assert.match(runtimeActorId,idPattern);
        const query = await collectTradeFxCashQueryReadiness({ session, runtimeActorId, fetchImpl });
        return { runtimeActorId, query };
      });
    const settings = await readSettings({ runtimeActorId });
    await verifyAlias();
    return { phase, profile:manifest.runtimeProfile, manifestHash, observedAt:now(),
      ...tradeFxRuntimeProfileBinding(manifest), candidateSha:manifest.candidate.sha, buildId:manifest.build.buildId,
      previousDeploymentId:manifest.previous.deploymentId, deploymentId:staged.id,
      runtimeActorId, query, settings, businessWrites:0 };
  };
}
