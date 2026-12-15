import { createRequire } from 'node:module';
import { authenticatedFunction } from './_authenticatedFunction.js';
import { currentDeploymentRequestSafety } from './_deploymentReadOnly.js';
import { marketCronDeploymentId } from './_marketCronIngress.js';
import { publicReleaseIdentity } from './release-identity.js';
import { readReleaseHistory } from './_releaseHistory.js';

export { readReleaseHistory } from './_releaseHistory.js';

const receipt = createRequire(import.meta.url)('./_runtime-build-receipt.json');

export async function resolveReleaseLabel({ client, deploymentId, identity, safety, vercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV) }) {
  const build = { buildId: identity.buildId, commit: identity.commit, sourceDigest: identity.sourceDigest, deploymentId };
  if (!vercel) return { environment: 'local', build };
  if (safety?.readOnly || !safety?.canonical) return { environment: 'staging', build };
  if (!deploymentId || !identity.buildId || !identity.commit || !identity.sourceDigest) return { environment: 'production', build, releasedAt: null };
  const { data, error } = await client.from('fcos_release_labels').select('deployment_id,build_id,commit_sha,released_at').eq('deployment_id', deploymentId).maybeSingle();
  if (!error && !data) return { environment: 'production', build, releasedAt: null, pending: true };
  if (error || data.deployment_id !== deploymentId || data.build_id !== identity.buildId || data.commit_sha !== identity.commit || !Number.isFinite(Date.parse(data.released_at))) {
    return { environment: 'production', build, releasedAt: null };
  }
  return { environment: 'production', build, releasedAt: data.released_at };
}

export default authenticatedFunction({
  handlerName: 'releaseLabel',
  async execute(_body, req, { client }) {
    if (req.method !== 'GET') throw Object.assign(new Error('Method not allowed.'), { status: 405 });
    const label = await resolveReleaseLabel({ client, deploymentId: marketCronDeploymentId(), identity: publicReleaseIdentity(receipt), safety: currentDeploymentRequestSafety() });
    if (req.headers?.['x-fcos-release-history'] !== '1') return label;
    return { ...label, history: await readReleaseHistory(client) };
  },
});
