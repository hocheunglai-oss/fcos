import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { FULL_ACCESS, FULL_CAPABILITIES, isAdministratorUserType } from '@/lib/authModules';
import { authConfigurationError, isLocalAdminAllowed, isSupabaseConfigured, supabase } from '@/lib/supabaseClient';
import { appClient } from '@/api/appClient';
import { clientSessionState, isCurrentClientSession, setClientSessionOwner } from './clientSessionState.js';

import { subscribeAccessRefresh } from './accessRefresh.js';

const AuthContext = createContext();

const LOCAL_ADMIN_USER = {
  id: 'local-admin',
  full_name: 'Vincent',
  email: 'vincent@cosulich.com.hk',
  role: 'admin',
  user_type: 'administrator',
  active: true,
};

const REPORT_ARCHIVE_MODULE_ID = 'report_archive';
const FCUNO_OIDC_PROVIDER = 'custom:fcuno';
const FCUNO_FORCE_REAUTH_KEY = 'fcos:fcuno-force-reauth';
const FAILED_SIGN_OUT_SESSION_KEY = 'fcos:failed-sign-out-session';
const fcunoOidcEnabled = import.meta.env.VITE_FCOS_ENABLE_FCUNO_OIDC === 'true';
const legacyPasswordLoginEnabled = import.meta.env.VITE_FCOS_ENABLE_FCUNO_LEGACY_PASSWORD_LOGIN === 'true';
const LOCAL_APPLICATIONS = [
  {
    id: 'fcos',
    name: 'FCOS',
    description: 'Trading, operations, finance, and management workflows.',
    iconKey: 'fcos',
    kind: 'internal',
    launchPath: '/',
    openMode: 'same_tab',
    roleId: 'member',
    roleLabel: 'Member',
    accessSource: 'module_access',
    status: 'active',
    available: true,
    blockingReason: null,
  },
];

function loginFailureMessage(error) {
  if (error?.type === 'user_inactive') return 'Your FCOS account is inactive.';
  if (error?.type === 'user_not_registered') return 'This account is not registered in FCOS.';
  if (error?.type === 'auth_required') return 'Your FCOS session could not be verified. Please sign in again.';
  return error?.message || 'FCOS could not verify your account.';
}

function fullAccessLevels() {
  return { [REPORT_ARCHIVE_MODULE_ID]: 'full' };
}

// This identifier can only block restoring the browser session. The server
// still verifies and authorizes any replacement session.
function browserSessionId(session) {
  try {
    const payload = session.access_token.split('.')[1];
    const { session_id: id } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
      ? id.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

async function loadSupabaseUser() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData?.session) return {
    user: null,
    access: {},
    accessLevels: {},
    applications: [],
    capabilities: {},
    error: { type: 'auth_required' },
  };

  const sessionId = browserSessionId(sessionData.session);
  const blockedSession = window.sessionStorage.getItem(FAILED_SIGN_OUT_SESSION_KEY);
  if (blockedSession && (!sessionId || blockedSession === 'unknown' || sessionId === blockedSession)) {
    return {
      user: null,
      forceReauthentication: true,
      blockedSessionId: blockedSession === 'unknown' ? sessionId : null,
      error: { type: 'auth_required' },
    };
  }

  const { data } = await appClient.functions.invoke('authContext', {}, { force: true });
  if (data?.error) {
    const message = String(data.error || 'Unable to verify your account.');
    if (data.code === 'FCUNO_IDENTITY_REAUTHENTICATION_REQUIRED' || data.code === 'FCUNO_IDENTITY_SESSION_REVOKED') {
      return { user: null, forceReauthentication: true, error: { type: 'auth_required', message } };
    }
    const normalizedMessage = message.toLowerCase();
    if (normalizedMessage.includes('inactive')) {
      return { user: null, access: {}, accessLevels: {}, error: { type: 'user_inactive' } };
    }
    if (normalizedMessage.includes('not registered')) {
      return { user: null, access: {}, accessLevels: {}, error: { type: 'user_not_registered' } };
    }
    if (normalizedMessage.includes('sign-in required') || normalizedMessage.includes('expired session')) {
      return { user: null, access: {}, accessLevels: {}, error: { type: 'auth_required' } };
    }
    throw new Error(message);
  }
  if (!data?.user || data.user.id !== sessionData.session.user?.id || data.user.active !== true) {
    throw new Error('Your FCOS session could not be verified. Please sign in again.');
  }
  return {
    user: data.user,
    sessionId,
    access: data.moduleAccess || {},
    permissionGroups: data.permissionGroups || [],
    accessRevision: data.accessRevision ?? null,
    grantSources: data.grantSources || {},
    accessLevels: data.moduleAccessLevels || {},
    applications: data.applications || [],
    capabilities: data.capabilities || {},
    deploymentCapabilities: typeof data.deploymentCapabilities?.mutationsAllowed === 'boolean'
      ? { mutationsAllowed: data.deploymentCapabilities.mutationsAllowed }
      : null,
    navigationPreferences: data.navigationPreferences || null,
    workspacePreferences: data.workspacePreferences || null,
    error: null,
  };
}

export const AuthProvider = ({ children }) => {
  const authRequest = useRef(0);
  const accessSnapshot = useRef(null);
  const loggingOut = useRef(false);
  const signOutFailed = useRef(false);
  const verifiedSessionId = useRef(null);
  const [user, setUser] = useState(null);
  const [moduleAccess, setModuleAccess] = useState({});
  const [moduleAccessLevels, setModuleAccessLevels] = useState({});
  const [applications, setApplications] = useState([]);
  const [capabilities, setCapabilities] = useState({});
  const [bootstrapPreferences, setBootstrapPreferences] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [isLoadingPublicSettings] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [groupAccess, setGroupAccess] = useState({ permissionGroups: [], accessRevision: null, grantSources: {} });
  const [deploymentCapabilities, setDeploymentCapabilities] = useState(null);
  const authMode = isSupabaseConfigured ? 'supabase' : isLocalAdminAllowed ? 'local' : 'unavailable';

  const applyLocalAdmin = useCallback(() => {
    if (!isLocalAdminAllowed) throw new Error(authConfigurationError);
    setClientSessionOwner(LOCAL_ADMIN_USER.id);
    setUser(LOCAL_ADMIN_USER);
    setModuleAccess({ ...FULL_ACCESS, terms_management: false });
    setModuleAccessLevels(fullAccessLevels());
    setApplications(LOCAL_APPLICATIONS);
    setCapabilities(FULL_CAPABILITIES);
    setDeploymentCapabilities({ mutationsAllowed: false });
    setBootstrapPreferences(null);
    setIsAuthenticated(true);
    setAuthError(null);
    setAuthChecked(true);
    setIsLoadingAuth(false);
  }, []);

  const checkUserAuth = useCallback(async ({ showLoader = true } = {}) => {
    if (loggingOut.current || signOutFailed.current) return { user: null, stale: true };
    const request = ++authRequest.current;
    const session = clientSessionState();
    setDeploymentCapabilities(null);
    if (showLoader) setIsLoadingAuth(true);
    setAuthError(null);
    try {
      if (!isSupabaseConfigured) {
        applyLocalAdmin();
        return { user: LOCAL_ADMIN_USER, error: null };
      }
      const result = await loadSupabaseUser();
      if (request !== authRequest.current || !isCurrentClientSession(session)) return { user: null, stale: true };
      setClientSessionOwner(result.user?.id);
      if (result.blockedSessionId && window.sessionStorage.getItem(FAILED_SIGN_OUT_SESSION_KEY) === 'unknown') {
        window.sessionStorage.setItem(FAILED_SIGN_OUT_SESSION_KEY, result.blockedSessionId);
      }
      if (result.forceReauthentication) window.sessionStorage.setItem(FCUNO_FORCE_REAUTH_KEY, 'true');
      else if (result.user) {
        window.sessionStorage.removeItem(FCUNO_FORCE_REAUTH_KEY);
        window.sessionStorage.removeItem(FAILED_SIGN_OUT_SESSION_KEY);
        verifiedSessionId.current = result.sessionId;
      }
      const nextAccessSnapshot = JSON.stringify([
        result.user?.id, result.user?.user_type, result.access, result.accessLevels, result.capabilities, result.deploymentCapabilities,
      ]);
      if (accessSnapshot.current !== nextAccessSnapshot) appClient.functions.clearCache();
      accessSnapshot.current = nextAccessSnapshot;
      setGroupAccess({ permissionGroups: result.permissionGroups || [], accessRevision: result.accessRevision ?? null, grantSources: result.grantSources || {} });
      setUser(result.user);
      setModuleAccess(result.access || {});
      setModuleAccessLevels(result.accessLevels || {});
      setApplications(result.applications || []);
      setCapabilities(result.capabilities || {});
      setDeploymentCapabilities(result.deploymentCapabilities || null);
      setBootstrapPreferences({
        navigation: result.navigationPreferences || null,
        workspace: result.workspacePreferences || null,
      });
      setIsAuthenticated(Boolean(result.user));
      setAuthError(result.error);
      setAuthChecked(true);
      return result;
    } catch (error) {
      if (request !== authRequest.current || !isCurrentClientSession(session)) return { user: null, stale: true };
      setClientSessionOwner(null);
      const nextError = { type: 'local_auth_error', message: error.message };
      setUser(null);
      setModuleAccess({});
      setModuleAccessLevels({});
      setApplications([]);
      setCapabilities({});
      setDeploymentCapabilities(null);
      setBootstrapPreferences(null);
      setAuthError(nextError);
      setIsAuthenticated(false);
      setAuthChecked(true);
      return { user: null, error: nextError };
    } finally {
      if (request === authRequest.current) setIsLoadingAuth(false);
    }
  }, [applyLocalAdmin]);

  useEffect(() => {
    checkUserAuth();
  }, [checkUserAuth]);

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;
    let pendingCheck;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' || loggingOut.current || signOutFailed.current) return;
      window.clearTimeout(pendingCheck);
      appClient.functions.clearCache();
      authRequest.current += 1;
      setDeploymentCapabilities(null);
      if (event === 'SIGNED_OUT' || clientSessionState().ownerId !== session?.user?.id) {
        setClientSessionOwner(null);
        setUser(null);
        setIsAuthenticated(false);
        setIsLoadingAuth(event !== 'SIGNED_OUT');
      }
      if (event === 'SIGNED_OUT') {
        setUser(null);
        setModuleAccess({});
        setModuleAccessLevels({});
        setApplications([]);
        setCapabilities({});
        setBootstrapPreferences(null);
        setIsAuthenticated(false);
        setAuthError({ type: 'auth_required' });
        setAuthChecked(true);
        setIsLoadingAuth(false);
        return;
      }
      pendingCheck = window.setTimeout(() => checkUserAuth({ showLoader: false }), 0);
    });
    return () => {
      window.clearTimeout(pendingCheck);
      data?.subscription?.unsubscribe();
    };
  }, [checkUserAuth]);

  useEffect(() => {
    if (!isSupabaseConfigured || !user?.id) return undefined;
    let pending = false;
    return subscribeAccessRefresh(async () => {
      if (pending || loggingOut.current) return;
      pending = true;
      try {
        await checkUserAuth({ showLoader: false });
      } finally { pending = false; }
    });
  }, [user?.id, checkUserAuth]);

  const login = async (email, password) => {
    if (!isSupabaseConfigured) {
      applyLocalAdmin();
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    signOutFailed.current = false;
    window.sessionStorage.removeItem(FAILED_SIGN_OUT_SESSION_KEY);
    const result = await checkUserAuth({ showLoader: true });
    if (!result?.user) throw new Error(loginFailureMessage(result?.error));
  };

  const loginWithFcuno = async (returnTo = '/') => {
    if (!isSupabaseConfigured) {
      applyLocalAdmin();
      return;
    }
    if (!fcunoOidcEnabled) throw new Error('FCUNO sign-in is not enabled for this FCOS environment.');
    const candidate = typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('//')
      ? returnTo
      : '/';
    const forceReauthentication = window.sessionStorage.getItem(FCUNO_FORCE_REAUTH_KEY) === 'true';
    window.sessionStorage.setItem('fcos:fcuno-return-to', candidate);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: FCUNO_OIDC_PROVIDER,
      options: {
        redirectTo: `${window.location.origin}/login?federated=1`,
        queryParams: forceReauthentication ? { prompt: 'login' } : undefined,
      },
    });
    if (error) {
      window.sessionStorage.removeItem('fcos:fcuno-return-to');
      throw error;
    }
  };

  const refreshApplications = async () => {
    if (!isSupabaseConfigured) {
      if (!isLocalAdminAllowed) throw new Error(authConfigurationError);
      setApplications(LOCAL_APPLICATIONS);
      return LOCAL_APPLICATIONS;
    }
    const { data } = await appClient.functions.invoke('portalApplicationsList', {}, { force: true });
    if (data?.error) throw new Error(data.error);
    const next = data?.applications || [];
    setApplications(next);
    return next;
  };

  const launchApplication = async (application) => {
    if (!application) throw new Error('Application is required.');
    if (application.kind === 'internal') return { launchPath: application.launchPath || '/' };
    if (!application.available) throw new Error(application.blockingReason || 'Application unavailable.');

    const launchWindow = window.open('about:blank', '_blank');
    if (launchWindow) {
      launchWindow.opener = null;
      launchWindow.document.title = `Opening ${application.name}`;
      launchWindow.document.body.textContent = `Opening ${application.name}...`;
    }
    try {
      const { data } = await appClient.functions.invoke('portalApplicationLaunch', {
        applicationId: application.id,
      }, { force: true });
      if (data?.error) throw new Error(data.error);
      if (!data?.launchUrl) throw new Error('The application did not return a launch address.');
      if (launchWindow) {
        launchWindow.location.replace(data.launchUrl);
        return { opened: true };
      }
      return { launchUrl: data.launchUrl, popupBlocked: true };
    } catch (error) {
      launchWindow?.close();
      await refreshApplications().catch(() => {});
      throw error;
    }
  };

  const logout = async () => {
    loggingOut.current = true;
    authRequest.current += 1;
    if (isSupabaseConfigured) {
      const previous = verifiedSessionId.current || window.sessionStorage.getItem(FAILED_SIGN_OUT_SESSION_KEY);
      window.sessionStorage.setItem(FAILED_SIGN_OUT_SESSION_KEY, previous || 'unknown');
      verifiedSessionId.current = null;
    }
    setIsLoadingAuth(true);
    setAuthChecked(false);
    setClientSessionOwner(null);
    setUser(null);
    setDeploymentCapabilities(null);
    setGroupAccess({ permissionGroups: [], accessRevision: null, grantSources: {} });
    setIsAuthenticated(false);
    setAuthError({ type: 'auth_required' });
    appClient.functions.clearCache();
    let portalFailures = [];
    if (isSupabaseConfigured && isAuthenticated) {
      window.sessionStorage.setItem(FCUNO_FORCE_REAUTH_KEY, 'true');
      try {
        const { data } = await appClient.functions.invoke('portalSignOut', {}, { force: true });
        portalFailures = data?.failures || (data?.error ? [{ applicationId: 'portal', message: data.error }] : []);
      } catch (error) {
        portalFailures = [{
          applicationId: 'portal',
          message: error.message || 'Application sessions could not be revoked.',
        }];
      }
    }
    if (isSupabaseConfigured) {
      try {
        const result = await supabase.auth.signOut({ scope: 'local' });
        if (result?.error) throw result.error;
        signOutFailed.current = false;
        window.sessionStorage.removeItem(FAILED_SIGN_OUT_SESSION_KEY);
      } catch {
        signOutFailed.current = true;
        window.sessionStorage.setItem(FCUNO_FORCE_REAUTH_KEY, 'true');
        portalFailures = [...portalFailures, {
          applicationId: 'fcos',
          message: 'The server-side FCOS session could not be revoked.',
        }];
      }
      if (portalFailures.length) {
        window.sessionStorage.setItem('fcos:portal-logout-warning', JSON.stringify(portalFailures));
      } else {
        window.sessionStorage.removeItem('fcos:portal-logout-warning');
      }
    }
    setUser(null);
    setModuleAccess({});
    setModuleAccessLevels({});
    setApplications([]);
    setCapabilities({});
    setBootstrapPreferences(null);
    setIsAuthenticated(false);
    setAuthChecked(true);
    loggingOut.current = false;
    setIsLoadingAuth(false);
    if (isLocalAdminAllowed) applyLocalAdmin();
    return { failures: portalFailures };
  };

  const navigateToLogin = () => checkUserAuth({ showLoader: true });
  const checkAppState = () => checkUserAuth({ showLoader: false });
  const hasModuleAccess = useCallback((moduleId) => {
    if (!moduleId) return true;
    if (moduleId === 'terms_management') return moduleAccess[moduleId] === true;
    if (isAdministratorUserType(user?.user_type)) return true;
    return moduleAccess[moduleId] === true;
  }, [moduleAccess, user?.user_type]);
  const isAdministrator = isAdministratorUserType(user?.user_type);
  const hasCapability = useCallback((capabilityId) => {
    if (!capabilityId) return true;
    if (isAdministratorUserType(user?.user_type)) return true;
    return capabilities[capabilityId] === true;
  }, [capabilities, user?.user_type]);

  const value = {
    user,
    moduleAccess,
    moduleAccessLevels,
    applications,
    capabilities,
    deploymentCapabilities,
    deploymentMutationAllowed: Boolean(user) && deploymentCapabilities?.mutationsAllowed === true,
    bootstrapPreferences,
    permissionGroups: user ? groupAccess.permissionGroups : [],
    accessRevision: user ? groupAccess.accessRevision : null,
    grantSources: user ? groupAccess.grantSources : {},
    isAuthenticated,
    isLoadingAuth,
    isLoadingPublicSettings,
    authError,
    appPublicSettings: { id: 'fcos', public_settings: {} },
    authChecked,
    authMode,
    isSupabaseConfigured,
    fcunoOidcEnabled,
    legacyPasswordLoginEnabled,
    isAdministrator,
    login,
    loginWithFcuno,
    logout,
    navigateToLogin,
    checkUserAuth,
    checkAppState,
    hasModuleAccess,
    hasCapability,
    refreshApplications,
    launchApplication,
  };

  return <AuthContext.Provider value={value}><React.Fragment key={user?.id || 'signed-out'}>{children}</React.Fragment></AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
