import assert from 'node:assert/strict';
import {digest} from '../contract.mjs';

export function weeklyRuntimeScopeDigest({deploymentId,buildId,stageMode,rosterDigest,rosterNonce}) {
  return digest({deploymentId,buildId,stageMode,rosterDigest,rosterNonce});
}

// The browser's intercepted, app-owned authentication request provides the
// approved administrator session in memory. A caller must first verify the
// immutable Vercel deployment and its exact application build.
export async function verifyStagedWeeklyRuntime({route, deployment, review}) {
  const origin = new URL(deployment.url);
  assert.equal(origin.protocol,'https:');
  assert.match(origin.hostname,/^[a-z0-9-]+\.vercel\.app$/u);
  assert.equal(deployment.url,origin.origin);
  assert.equal(deployment.aliasAssigned,false);
  assert.match(deployment.id,/^dpl_[A-Za-z0-9]+$/u);
  assert.equal(deployment.id,review.deploymentId);
  assert.equal(deployment.buildId,review.buildId);
  assert.match(review.rosterDigest,/^[a-f0-9]{64}$/u);
  assert(['activation','delivery-disabled'].includes(review.stageMode));
  const activating = review.stageMode === 'activation';
  assert.equal(route.request().url(),origin.origin+'/api/functions/authContext');
  assert.equal(route.request().method(),'POST');

  const url = origin.origin+'/api/functions/missingNomBWeeklyRuntimeProof';
  const response = await route.fetch({
    url,method:'POST',maxRedirects:0,maxRetries:0,timeout:15000,
    postData:JSON.stringify({deploymentId:deployment.id,rosterDigest:review.rosterDigest}),
  });
  try {
    assert.equal(response.url(),url);
    assert.equal(response.status(),200);
    const headers = response.headers();
    assert.equal(headers['cache-control'],'no-store');
    assert.equal(headers['x-fcos-handler-mutation'],'0');
    assert.equal(headers['x-fcos-external-action'],'0');
    assert.deepEqual(await response.json(),{
      deploymentId:deployment.id,weeklyConfigured:activating,rosterMatches:activating,readOnly:true,outboundAllowed:false,
    });
    return {deploymentId:deployment.id,buildId:deployment.buildId,scopeDigest:weeklyRuntimeScopeDigest(review),weeklyConfigurationVerified:true,
      rosterVerified:activating,readOnlyVerified:true,outboundDenied:true};
  } finally {
    await response.dispose();
  }
}
