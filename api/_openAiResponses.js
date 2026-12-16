import { fcosConnectionIdentifier } from '../config/fcosConnections.js';
import { currentDeploymentRequestSafety, requireDeploymentMutationAllowed } from './_deploymentReadOnly.js';

export function fetchOpenAiResponses(fetchImpl, options) {
  requireDeploymentMutationAllowed(true);
  return fetchImpl('https://api.openai.com/v1/responses', options);
}

export const AI_MODELS_FOR_RELEASE = Object.freeze([
  'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra',
]);

export async function readStagedAiModelAccess({
  administrator, env = process.env, fetchImpl = fetch,
} = {}) {
  const safety = currentDeploymentRequestSafety();
  if (!administrator || safety?.readOnly !== true || safety.canonical !== false
    || env.VERCEL !== '1' || env.VERCEL_ENV !== 'production'
    || env.VERCEL_PROJECT_ID !== fcosConnectionIdentifier('vercel', 'Project ID')
    || !safety.hostname || safety.hostname !== env.VERCEL_URL
    || !/^dpl_[A-Za-z0-9]+$/.test(env.VERCEL_DEPLOYMENT_ID || '')) {
    throw Object.assign(new Error('Model verification requires the protected FCOS staging deployment and an administrator.'), {
      status: 403, code: 'AI_MODEL_ACCESS_SCOPE_REQUIRED',
    });
  }

  const unavailable = () => Object.assign(new Error('Unable to verify the FCOS runtime model list.'), {
    status: 503, code: 'AI_MODEL_ACCESS_UNAVAILABLE',
  });
  if (!env.OPENAI_API_KEY) throw unavailable();

  try {
    const response = await fetchImpl('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw unavailable();
    const result = await response.json();
    if (result?.object !== 'list' || !Array.isArray(result.data)) throw unavailable();
    const listed = new Set(result.data.filter(model => !model?.shutdown_date).map(model => model?.id));
    return {
      deploymentId: env.VERCEL_DEPLOYMENT_ID,
      models: Object.fromEntries(AI_MODELS_FOR_RELEASE.map(id => [id, listed.has(id)])),
    };
  } catch {
    throw unavailable();
  }
}
