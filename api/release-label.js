import { createRequire } from 'node:module';
import { authenticatedFunction } from './_authenticatedFunction.js';
import { currentDeploymentRequestSafety } from './_deploymentReadOnly.js';
import { marketCronDeploymentId } from './_marketCronIngress.js';
import { publicReleaseIdentity } from './release-identity.js';

const receipt = createRequire(import.meta.url)('./_runtime-build-receipt.json');

// Keyset pagination avoids the provider's row limit and avoids skipping rows when
// a new release is inserted while the history is being read.
export async function readReleaseHistory(client) {
  const history = [];
  let cursor = null;
  try {
    for (;;) {
      let query = client.from('fcos_release_labels').select('deployment_id,build_id,commit_sha,released_at,notes')
        .order('released_at', { ascending: false }).order('deployment_id', { ascending: false }).limit(200);
      if (cursor) query = query.or(`released_at.lt.${cursor.released_at},and(released_at.eq.${cursor.released_at},deployment_id.lt.${cursor.deployment_id})`);
      const { data, error } = await query;
      if (error || !Array.isArray(data)) return null;
      for (const row of data) {
        if (!/^dpl_[A-Za-z0-9]+$/.test(row.deployment_id) || !/^[0-9T:.+Z-]+$/.test(row.released_at) || !Number.isFinite(Date.parse(row.released_at))) return null;
        const notes = row.notes && typeof row.notes.title === 'string' && row.notes.title.trim()
          && Array.isArray(row.notes.changes) && row.notes.changes.length
          && row.notes.changes.every(change => typeof change === 'string' && change.trim())
          ? row.notes : { title: 'FCOS update', changes: ['Released an FCOS application update.'] };
        history.push({ buildId: row.build_id, commit: row.commit_sha, releasedAt: row.released_at, title: notes.title, changes: notes.changes });
      }
      if (data.length < 200) return history;
      const next = data[data.length - 1];
      if (cursor && next.released_at === cursor.released_at && next.deployment_id === cursor.deployment_id) return null;
      cursor = next;
    }
  } catch { return null; }
}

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
