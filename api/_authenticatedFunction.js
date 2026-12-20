import { deploymentSafeSupabaseFetch } from './_deploymentReadOnlyFetch.js';
import { loadEffectiveGroupAccess } from './_accessGroups.js';
import { requireDeploymentMutationAllowed, withDeploymentRequestSafety } from './_deploymentReadOnly.js';
import { createClient } from '@supabase/supabase-js';
import { serverSupabaseConfig } from './_supabaseConfig.js';
import { enforceFcunoFederatedAccess, fcunoFederationConfig } from './_fcunoIdentityFederation.js';
import { requireReadOnlyCiOperation, isReadOnlyCiProfile, ciModuleAccess } from './_readOnlyCiAccess.js';
import { reportSystemError, shouldNotifySystemError } from './_systemErrorNotifications.js';
import {
  logRequestTelemetry,
  recordRequestFailure,
  recordSupabaseRequest,
  requestIdFrom,
  runWithRequestTelemetry,
  telemetryResponseHeaders,
} from './_requestTelemetry.js';

const MAX_JSON_BODY_BYTES = 256 * 1024;
const MAX_STANDALONE_JSON_BODY_BYTES = 1024 * 1024;
let cachedClient = null;

function endpointError(message, status = 500, code = 'FCOS_ENDPOINT_ERROR', expose = status < 500) {
  return Object.assign(new Error(message), { status, code, expose });
}

function serviceClient() {
  if (cachedClient) return cachedClient;
  const config = serverSupabaseConfig();
  if (!config.configured) {
    throw endpointError('FCOS server storage is unavailable.', 503, 'FCOS_STORAGE_UNAVAILABLE');
  }
  /** @type {typeof fetch} */
  const trackedFetch = async (input, init) => {
    const startedAt = Date.now();
    try {
      const response = await deploymentSafeSupabaseFetch(input, init);
      recordSupabaseRequest({ durationMs: Date.now() - startedAt, ok: response.ok });
      return response;
    } catch (error) {
      recordSupabaseRequest({ durationMs: Date.now() - startedAt, ok: false });
      throw error;
    }
  };
  cachedClient = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: trackedFetch },
  });
  return cachedClient;
}

function bearerToken(req) {
  const header = req?.headers?.authorization || req?.headers?.Authorization || '';
  return String(header).match(/^Bearer\s+(.+)$/i)?.[1] || null;
}

export async function requireActiveUser(req, { existingFederatedSessionOnly = false } = {}) {
  if (existingFederatedSessionOnly && !fcunoFederationConfig().federationEnabled) {
    throw endpointError('Federated sign-in required.', 403, 'FCOS_FEDERATION_REQUIRED');
  }
  const token = bearerToken(req);
  if (!token) throw endpointError('Sign-in required.', 401, 'FCOS_SIGN_IN_REQUIRED');
  const client = serviceClient();
  const { data: auth, error: authError } = await client.auth.getUser(token);
  if (authError || !auth?.user) {
    throw endpointError('Invalid or expired session. Sign in again.', 401, 'FCOS_SESSION_INVALID');
  }
  const { data: storedProfile, error } = await client
    .from('user_profiles')
    .select('id,email,full_name,user_type,active,use_type_defaults')
    .eq('id', auth.user.id)
    .maybeSingle();
  if (error) throw error;
  const profile = await enforceFcunoFederatedAccess({
    client,
    authUser: auth.user,
    profile: storedProfile,
    accessToken: token,
    providerAccessToken: existingFederatedSessionOnly ? null : req.headers?.['x-fcos-fcuno-provider-token'] || null,
    existingFederatedSessionOnly,
  });
  if (!profile) throw endpointError('User is not registered.', 403, 'FCOS_USER_UNREGISTERED');
  if (!profile.active) throw endpointError('User is inactive.', 403, 'FCOS_USER_INACTIVE');
  return { client, authUser: auth.user, profile };
}

async function requireModuleAccess(context, moduleId) {
  if (!moduleId) return;
  if (isReadOnlyCiProfile(context.profile)) {
    if (ciModuleAccess([moduleId])[moduleId] === true) return;
    throw endpointError('The CI identity does not have access to this module.', 403, 'FCOS_MODULE_FORBIDDEN');
  }
  const access = await loadEffectiveGroupAccess(context.client, context.profile);
  if (![true, 'read', 'full'].includes(access.permissions?.[moduleId])) {
    throw endpointError('You do not have access to this FCOS module.', 403, 'FCOS_MODULE_FORBIDDEN');
  }
}

async function readBody(req, maxJsonBodyBytes) {
  if (req.method === 'GET') return {};
  if (req.body && typeof req.body === 'object') {
    const bodyBytes = Buffer.isBuffer(req.body) ? req.body.length : Buffer.byteLength(JSON.stringify(req.body), 'utf8');
    if (bodyBytes > maxJsonBodyBytes) {
      throw endpointError('Request body is too large.', 413, 'FCOS_REQUEST_TOO_LARGE');
    }
    return req.body;
  }
  const rawBody = typeof req.body === 'string'
    ? req.body
    : Buffer.concat(await (async () => {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > maxJsonBodyBytes) {
            throw endpointError('Request body is too large.', 413, 'FCOS_REQUEST_TOO_LARGE');
          }
          chunks.push(chunk);
        }
        return chunks;
      })()).toString('utf8');
  if (Buffer.byteLength(rawBody || '', 'utf8') > maxJsonBodyBytes) {
    throw endpointError('Request body is too large.', 413, 'FCOS_REQUEST_TOO_LARGE');
  }
  try {
    return rawBody ? JSON.parse(rawBody) : {};
  } catch {
    throw endpointError('Request body must be valid JSON.', 400, 'FCOS_INVALID_JSON');
  }
}

function publicError(error, status, requestId) {
  const expose = status < 500 || error?.expose === true;
  const message = expose
    ? String(error?.message || 'The FCOS request could not be completed.')
    : 'FCOS could not complete this operation. Use the request reference when reporting the problem.';
  return {
    error: message,
    message,
    code: String(error?.code || (status >= 500 ? 'FCOS_INTERNAL_ERROR' : 'FCOS_REQUEST_REJECTED'))
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_')
      .slice(0, 100),
    requestId,
  };
}

function sendJson(res, payload, status = 200) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  for (const [name, value] of Object.entries(telemetryResponseHeaders())) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}

/**
 * @param {{
 *   handlerName: string | ((req: import('node:http').IncomingMessage) => string),
 *   moduleId?: string | null,
 *   mutation?: boolean | ((req: import('node:http').IncomingMessage) => boolean),
 *   externalAction?: boolean,
 *   maxJsonBodyBytes?: number,
 *   execute: (body: Record<string, unknown>, req: import('node:http').IncomingMessage, context: {client: ReturnType<typeof serviceClient>, authUser: unknown, profile: Record<string, any>}) => Promise<unknown> | unknown,
 * }} options
 */
export function authenticatedFunction({
  handlerName, moduleId = null, mutation = false, externalAction = false, maxJsonBodyBytes = MAX_JSON_BODY_BYTES, execute,
}) {
  if (!Number.isSafeInteger(maxJsonBodyBytes) || maxJsonBodyBytes < 1 || maxJsonBodyBytes > MAX_STANDALONE_JSON_BODY_BYTES) {
    throw new RangeError('Invalid standalone JSON body limit.');
  }
  return withDeploymentRequestSafety(async function handler(req, res) {
    const requestId = requestIdFrom(req);
    const resolvedHandlerName = typeof handlerName === 'function' ? handlerName(req) : handlerName;
    return runWithRequestTelemetry({ handler: resolvedHandlerName, requestId }, async () => {
      try {
        if (!['GET', 'POST'].includes(req.method)) return sendJson(res, { error: 'Method not allowed.' }, 405);
        const requestMutation = typeof mutation === 'function' ? mutation(req) : mutation;
        res.setHeader('X-FCOS-Handler-Mutation', requestMutation ? '1' : '0');
        res.setHeader('X-FCOS-External-Action', externalAction ? '1' : '0');
        requireDeploymentMutationAllowed(requestMutation || externalAction);
        const context = await requireActiveUser(req);
        requireReadOnlyCiOperation(context.profile, resolvedHandlerName, {}, { mutation: requestMutation });
        await requireModuleAccess(context, moduleId);
        const body = await readBody(req, maxJsonBodyBytes);
        requireReadOnlyCiOperation(context.profile, resolvedHandlerName, body, { mutation: requestMutation });
        const result = await execute(body, req, context);
        return sendJson(res, result);
      } catch (error) {
        // Preserve the governed CI denial contract while the deployment guard
        // rejects mutations before authentication can provision or bind a user.
        if (error?.code === 'FCOS_DEPLOYMENT_READ_ONLY' && process.env.FCOS_ENABLE_READ_ONLY_CI === 'true') {
          error.code = 'FCOS_CI_READ_ONLY';
        }
        const status = Number(error?.status || error?.statusCode || 500);
        recordRequestFailure(error, status);
        if (shouldNotifySystemError(status)) {
          try {
            await reportSystemError(serviceClient(), {
              handler: resolvedHandlerName,
              error,
              status,
              requestId,
            });
          } catch (notificationError) {
            console.error('[system-error-notification] recording failed', {
              handler: resolvedHandlerName,
              code: notificationError?.code || 'SYSTEM_ERROR_RECORDING_FAILED',
            });
          }
        }
        return sendJson(res, publicError(error, status, requestId), status);
      } finally {
        logRequestTelemetry(res.statusCode || 500);
      }
    });
  });
}
