import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Archive, CalendarOff, CheckCircle2, Inbox, Keyboard, Loader2, Mail, Newspaper, RefreshCw, Search, Send, Settings2, ShieldAlert, ShieldCheck, Trash2, X, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PageHeader from '@/components/common/PageHeader';
import PageMethodology from '@/components/common/PageMethodology';
import { EMAIL_ROUTER_METHODOLOGY } from '@/lib/pageMethodologyIndex';
import { cn } from '@/lib/utils';
import { actionLabel, emailRouter, isLikelyUncertain, newOperationId, normaliseActionResult, normaliseDetailResponse, normaliseListResponse } from '@/lib/emailRouter';
import { supabase } from '@/lib/supabaseClient';
import EmailActionDialog from './EmailActionDialog';
import EmailMessageList from './EmailMessageList';
import EmailMessageSheet, { EmailMessageActions, EmailMessageDetail } from './EmailMessageSheet';
import EmailRedirectPanel from './EmailRedirectPanel';
import EmailRoutingLeaveDialog from './EmailRoutingLeaveDialog';
import EmailRouterOperationsDialog, { EmailRouterFreshness } from './EmailRouterOperationsDialog';
import { navigationCacheOptions } from '@/lib/navigationCachePolicy';
import { useAuth } from '@/lib/AuthContext';
import { emailRouterShortcut, recordEmailRouterClientMetric } from '@/lib/emailRouterEnhancements';

const EmailRouterSettings = lazy(() => import('./EmailRouterSettings'));

const LIMIT = 30;
const ACTION_STATUS_POLL_DELAYS = [1_500, 2_500, 4_000, 6_000, 8_000, 10_000];
const ACTION_STATUS_POLL_TIMEOUT_MS = 75_000;
const folderTabClass = 'shrink-0 gap-1.5';
const folderIconClass = 'h-3.5 w-3.5';
const shortcutKeyClass = 'rounded border bg-muted px-2 py-0.5';

function messageError(data, fallback) {
  return data?.error || fallback || '';
}

function recordEmailRouterTiming(operation, startedAt, server = null) {
  if (typeof window === 'undefined' || typeof window.performance?.now !== 'function') return;
  const detail = {
    operation,
    durationMs: Math.max(0, Math.round(window.performance.now() - startedAt)),
    ...(server && typeof server === 'object' ? { server } : {}),
  };
  window.dispatchEvent(new CustomEvent('fcos:email-router-performance', { detail }));
  recordEmailRouterClientMetric({ operation, durationMs: detail.durationMs, outcome: 'success' });
}

function ResultNotice({ result, compact = false, loading, unavailable }) {
  const idleLabel = unavailable ? 'Mailbox unavailable' : loading ? 'Loading mailbox…' : 'No mail action yet';
  if (!result) return <div className={cn('flex items-center border border-border bg-background/60 text-muted-foreground', compact ? 'min-h-9 px-3 py-2 text-xs' : 'min-h-12 px-4 py-3 text-sm')} role="status" aria-live="polite"><Mail className="mr-2 h-4 w-4 shrink-0" />{compact ? <><span className="sm:hidden">Ready</span><span className="hidden sm:inline">{idleLabel}</span></> : idleLabel}</div>;
  const tracking = result.tracking === true;
  const filingReview = result.filingNeedsReview === true;
  const pending = !filingReview && (tracking || result.status === 'submitted');
  const accepted = result.status === 'draft_created';
  const Icon = result.status === 'confirmed' ? CheckCircle2 : filingReview || result.status === 'uncertain' && !tracking ? ShieldCheck : pending ? Loader2 : accepted ? CheckCircle2 : XCircle;
  const tone = result.status === 'confirmed' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : filingReview || result.status === 'uncertain' && !tracking ? 'border-amber-200 bg-amber-50 text-amber-950' : pending || accepted ? 'border-blue-200 bg-blue-50 text-blue-950' : 'border-red-200 bg-red-50 text-red-900';
  const label = result.status === 'confirmed' ? 'Confirmed' : filingReview ? 'Sent · filing needs review' : tracking ? (accepted ? 'Sending securely' : 'Confirming') : result.status === 'uncertain' ? 'Outcome uncertain' : accepted ? 'Queued securely' : result.status === 'submitted' ? 'Submitted' : 'Failed';
  return <div className={cn('flex min-h-12 items-start gap-3 border px-4 py-3 text-sm', tone)} role="status" aria-live="polite"><Icon className={cn('mt-0.5 h-4 w-4 shrink-0', pending && 'animate-spin')} /><div className="min-w-0"><span className="font-semibold">{label}</span><span className="mx-1">·</span>{actionLabel(result.action)}<p className="mt-0.5 break-words">{result.message}</p></div></div>;
}

export default function EmailRouterWorkspace({ settingsOpen = false, onSettingsOpenChange = () => {} }) {
  const { isAdministrator } = useAuth();
  const [useDetailSheet, setUseDetailSheet] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1280);
  const [folder, setFolder] = useState('inbox');
  const [search, setSearch] = useState('');
  const [messages, setMessages] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [cursorStack, setCursorStack] = useState([]);
  const [currentCursor, setCurrentCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedBatchIds, setSelectedBatchIds] = useState(() => new Set());
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [actionDialog, setActionDialog] = useState(null);
  const [directory, setDirectory] = useState([]);
  const [presets, setPresets] = useState([]);
  const [routingFolders, setRoutingFolders] = useState([]);
  const [routeAction, setRouteAction] = useState('redirect');
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionResult, setActionResult] = useState(null);
  const [advisor, setAdvisor] = useState(null);
  const [advisorLoading, setAdvisorLoading] = useState(false);
  const [advisorError, setAdvisorError] = useState('');
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [operationsOpen, setOperationsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [batchResult, setBatchResult] = useState(null);
  const requestId = useRef(0);
  const loadListRef = useRef(null);
  const messagesRef = useRef([]);
  const detailCacheRef = useRef(new Map());
  const detailAbortRef = useRef(null);
  const searchRef = useRef(null);
  const routePanelRef = useRef(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    const actionId = actionResult?.actionId;
    const shouldTrack = Boolean(actionId) && actionResult?.filingNeedsReview !== true
      && (actionResult?.tracking === true || ['draft_created', 'submitted'].includes(actionResult?.status));
    if (!shouldTrack) return undefined;
    let active = true;
    let timer = null;
    let attempt = 0;
    const startedAt = Date.now();
    const messageId = actionResult.messageId;
    const action = actionResult.action;

    const schedule = () => {
      if (!active) return;
      const delay = ACTION_STATUS_POLL_DELAYS[Math.min(attempt, ACTION_STATUS_POLL_DELAYS.length - 1)];
      attempt += 1;
      timer = window.setTimeout(poll, delay);
    };
    const poll = async () => {
      if (!active) return;
      try {
        const response = await emailRouter.actionStatus({ actionId }, { force: true, cache: false, invalidateCache: false });
        if (!active) return;
        let next = { ...normaliseActionResult(response.data, action), messageId };
        const pending = next.filingNeedsReview !== true && (next.tracking === true || ['draft_created', 'submitted'].includes(next.status));
        if (pending && Date.now() - startedAt >= ACTION_STATUS_POLL_TIMEOUT_MS) {
          next = {
            ...next,
            status: 'uncertain',
            tracking: false,
            message: 'Microsoft 365 has not confirmed the outcome yet. FCOS will not resend automatically; review Sent Items before retrying.',
          };
        }
        setActionResult((current) => current?.actionId === actionId ? next : current);
        if (next.status === 'confirmed') {
          loadListRef.current?.({ cursor: currentCursor, history: cursorStack, foreground: false, force: true, silent: true });
          return;
        }
        if (next.filingNeedsReview !== true && (next.tracking === true || ['draft_created', 'submitted'].includes(next.status))) schedule();
      } catch {
        if (!active) return;
        if (Date.now() - startedAt >= ACTION_STATUS_POLL_TIMEOUT_MS) {
          setActionResult((current) => current?.actionId === actionId ? {
            ...current,
            status: 'uncertain',
            tracking: false,
            message: 'FCOS could not confirm the Microsoft 365 outcome. It will not resend automatically; review Sent Items before retrying.',
          } : current);
          return;
        }
        schedule();
      }
    };
    schedule();
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [actionResult?.actionId]);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1279px)');
    const update = () => setUseDetailSheet(query.matches);
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  }, []);

  const loadRoutingOptions = useCallback(async ({ force = false } = {}) => {
    setDirectoryLoading(true);
    setDirectoryError('');
    try {
      const applyDirectory = (directoryResponse) => {
        const directoryFailure = messageError(directoryResponse.data);
        if (directoryFailure) return;
        setDirectory(directoryResponse.data?.directory || directoryResponse.data?.destinations || directoryResponse.data?.items || []);
        setPresets(directoryResponse.data?.presets || []);
        setRoutingFolders(directoryResponse.data?.folders || []);
      };
      const directoryResponse = await emailRouter.directory({}, { ...navigationCacheOptions('collaboration', applyDirectory), force });
      const directoryFailure = messageError(directoryResponse.data);
      if (directoryFailure) {
        setDirectory([]);
        setPresets([]);
        setRoutingFolders([]);
        setDirectoryError(directoryFailure);
      } else {
        setDirectory(directoryResponse.data?.directory || directoryResponse.data?.destinations || directoryResponse.data?.items || []);
        setPresets(directoryResponse.data?.presets || []);
        setRoutingFolders(directoryResponse.data?.folders || []);
      }
    } catch (error) {
      setDirectory([]);
      setPresets([]);
      setRoutingFolders([]);
      setDirectoryError(error?.message || 'The routing directory is unavailable.');
    } finally {
      setDirectoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRoutingOptions();
  }, [loadRoutingOptions]);

  const loadList = async ({ cursor = null, history = [], foreground = true, force = false, silent = false } = {}) => {
    const startedAt = typeof window !== 'undefined' ? window.performance.now() : 0;
    const id = ++requestId.current;
    if (foreground) setLoading(true); else if (!silent) setLoadingMore(true);
    setListError('');
    try {
      const applyList = (response) => {
        if (id !== requestId.current) return;
        const error = messageError(response.data);
        if (error) {
          setListError(error);
          if (foreground) setMessages([]);
          return;
        }
        const result = normaliseListResponse(response.data);
        setListError('');
        setMessages(result.messages);
        setSelectedBatchIds((selected) => new Set([...selected].filter((messageId) => result.messages.some((message) => message.id === messageId))));
        setNextCursor(result.nextCursor);
        setCurrentCursor(cursor);
        setCursorStack(history);
        setSelectedId((selected) => result.messages.some((message) => message.id === selected) ? selected : null);
        setDetail((current) => result.messages.some((message) => message.id === current?.id) ? current : null);
      };
      const response = await emailRouter.list(
        { folder, query: search.trim(), cursor, limit: LIMIT },
        cursor ? { cache: true, cacheTtlMs: 30_000, force } : { ...navigationCacheOptions('collaboration', applyList), force },
      );
      applyList(response);
      recordEmailRouterTiming('mailbox_list', startedAt, response.data?.performance);
    } catch (error) {
      if (id !== requestId.current) return;
      setListError(error?.message || 'The mailbox service is unavailable.');
      if (foreground) setMessages([]);
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };
  loadListRef.current = loadList;

  useEffect(() => {
    const handleBackgroundSync = () => {
      detailCacheRef.current.clear();
      loadListRef.current?.({ cursor: currentCursor, history: cursorStack, foreground: false, force: true, silent: true });
    };
    window.addEventListener('fcos:email-router-synced', handleBackgroundSync);
    return () => window.removeEventListener('fcos:email-router-synced', handleBackgroundSync);
  }, [currentCursor, cursorStack]);

  useEffect(() => {
    const handle = window.setTimeout(() => loadList({ cursor: null, history: [] }), 250);
    return () => window.clearTimeout(handle);
  }, [folder, search]);

  const cacheDetail = useCallback((message) => {
    if (!message?.id) return;
    const cache = detailCacheRef.current;
    cache.delete(message.id);
    cache.set(message.id, { message, expiresAt: Date.now() + 60_000 });
    while (cache.size > 12) cache.delete(cache.keys().next().value);
  }, []);

  const prefetchMessage = useCallback((message) => {
    if (!message?.id) return;
    const cached = detailCacheRef.current.get(message.id);
    if (cached?.expiresAt > Date.now()) return;
    emailRouter.detail(
      { messageId: message.id, hasAttachments: message.hasAttachments === true },
      { cache: true, cacheTtlMs: 60_000, invalidateCache: false },
    ).then((response) => {
      if (!response.data?.error) cacheDetail(normaliseDetailResponse(response.data));
    }).catch(() => null);
  }, [cacheDetail]);

  useEffect(() => {
    if (!selectedId) return undefined;
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    let active = true;
    const cached = detailCacheRef.current.get(selectedId);
    const cachedMessage = cached?.expiresAt > Date.now() ? cached.message : null;
    setDetailLoading(!cachedMessage);
    setDetailError('');
    setAdvisor(null);
    setAdvisorError('');
    const fallback = messagesRef.current.find((message) => message.id === selectedId) || null;
    setDetail(cachedMessage || fallback);
    const applyDetail = (response) => {
      if (!active) return;
      const error = messageError(response.data);
      if (error) setDetailError(error);
      else {
        setDetailError('');
        const normalized = normaliseDetailResponse(response.data);
        cacheDetail(normalized);
        setDetail(normalized);
      }
      setDetailLoading(false);
    };
    const startedAt = window.performance.now();
    emailRouter.detail(
      { messageId: selectedId, hasAttachments: fallback?.hasAttachments === true },
      { ...navigationCacheOptions('collaboration', applyDetail), signal: controller.signal },
    ).then((response) => {
      applyDetail(response);
      recordEmailRouterTiming('message_detail', startedAt, response.data?.performance);
    }).catch((error) => { if (active && error?.name !== 'AbortError') { setDetailError(error?.message || 'Message details are unavailable.'); recordEmailRouterClientMetric({ operation: 'message_detail', outcome: 'failed' }); } }).finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [cacheDetail, selectedId]);

  const loadAdvisor = async () => {
    if (!detail) return;
    setAdvisorLoading(true);
    setAdvisorError('');
    try {
      const response = await emailRouter.advisor({ messageId: detail.id }, { force: true });
      if (response.data?.error) setAdvisorError(response.data.error);
      else setAdvisor(response.data?.recommendation || null);
    } catch (error) {
      setAdvisorError(error?.message || 'Email Router Advisor is unavailable.');
    } finally {
      setAdvisorLoading(false);
    }
  };

  const submitAction = async (payload, sourceMessage = detail, { refreshList = true } = {}) => {
    if (!sourceMessage || (['undo', 'retry'].includes(payload.action) && !actionDialog)) return null;
    const startedAt = window.performance.now();
    const operationId = newOperationId();
    const submitted = { status: 'submitted', action: payload.action, messageId: sourceMessage.id, message: 'FCOS submitted the action request and is waiting for confirmation.' };
    setSubmitting(true);
    setActionResult(submitted);
    let response;
    try {
      response = payload.action === 'undo'
        ? await emailRouter.undo({ messageId: sourceMessage.id, undoToken: actionDialog.undoResult?.undoToken, actionId: actionDialog.undoResult?.actionId, operationId })
        : payload.action === 'retry'
          ? await emailRouter.retry({ messageId: sourceMessage.id, actionId: actionDialog.undoResult?.actionId, confirmedNotSent: true, operationId })
        : await emailRouter.action({ messageId: sourceMessage.id, threadId: sourceMessage.threadId || null, operationId, ...payload });
      const result = { ...normaliseActionResult(response.data, payload.action), messageId: sourceMessage.id };
      recordEmailRouterTiming(`action_${payload.action}`, startedAt, response.data?.performance);
      setActionResult(result);
      setDetail((current) => current?.id === sourceMessage.id ? { ...current, actionHistory: [{ id: result.actionId || operationId, action: result.action, status: result.status, detail: result.message, at: new Date().toISOString() }, ...(current.actionHistory || [])] } : current);
      setActionDialog(null);
      if (refreshList && result.status === 'confirmed') loadList({ cursor: currentCursor, history: cursorStack, foreground: false, force: true });
      return result;
    } catch (error) {
      const result = { status: isLikelyUncertain(error?.message) ? 'uncertain' : 'failed', action: payload.action, messageId: sourceMessage.id, message: error?.message || 'The action did not complete.' };
      setActionResult(result);
      setActionDialog(null);
      return result;
    } finally {
      setSubmitting(false);
    }
  };

  const openAction = async (action, undoResult = null) => {
    if (!detail || submitting) return;
    if (action === 'archive' || action === 'move_market_report') {
      const movedMessage = detail;
      const movedIndex = Math.max(0, messagesRef.current.findIndex((message) => message.id === movedMessage.id));
      setMessages((current) => current.filter((message) => message.id !== movedMessage.id));
      setSelectedId(null);
      setDetail(null);
      const payload = action === 'archive'
        ? { action: 'archive' }
        : { action: 'move', destinationFolderKey: 'market_report' };
      const result = await submitAction(payload, movedMessage, { refreshList: false });
      if (result?.status === 'failed') {
        setMessages((current) => {
          if (current.some((message) => message.id === movedMessage.id)) return current;
          const restored = [...current];
          restored.splice(Math.min(movedIndex, restored.length), 0, movedMessage);
          return restored;
        });
        setSelectedId(movedMessage.id);
        setDetail(movedMessage);
      }
      return;
    }
    if (action === 'forward') {
      setRouteAction('forward');
      loadRoutingOptions({ force: true });
      return;
    }
    setActionDialog({ action, undoResult });
  };

  const retryFiling = async () => {
    if (!actionResult?.actionId || submitting) return;
    setSubmitting(true);
    try {
      const response = await emailRouter.retryFiling({ actionId: actionResult.actionId }, { force: true, cache: false });
      setActionResult({ ...normaliseActionResult(response.data, actionResult.action), messageId: actionResult.messageId });
      loadList({ cursor: currentCursor, history: cursorStack, foreground: false, force: true, silent: true });
    } catch (error) {
      setActionResult((current) => ({ ...current, status: 'failed', message: error?.message || 'The source message could not be filed.' }));
    } finally {
      setSubmitting(false);
    }
  };

  const fetchAttachment = useCallback(async (attachment) => {
    if (!detail) return;
    const startedAt = window.performance.now();
    try {
      const session = await supabase.auth.getSession();
      const accessToken = session.data?.session?.access_token;
      if (!accessToken) throw new Error('Sign in again to download this attachment.');
      const downloadFrom = (url) => fetch(url, { headers: { authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      let streamUrl = attachment.streamUrl && new Date(attachment.streamExpiresAt || 0).getTime() > Date.now()
        ? attachment.streamUrl
        : null;
      if (!streamUrl) {
        const response = await emailRouter.attachmentUrl({ messageId: detail.id, attachmentId: attachment.id || attachment.attachmentId }, { force: true });
        streamUrl = response.data?.url || (response.data?.token ? `/api/email-router-attachment?token=${encodeURIComponent(response.data.token)}` : null);
        if (!streamUrl) throw new Error(messageError(response.data, 'Attachment download is unavailable.'));
      }
      let download = await downloadFrom(streamUrl);
      if (!download.ok && attachment.streamUrl && [401, 403].includes(download.status)) {
        const response = await emailRouter.attachmentUrl({ messageId: detail.id, attachmentId: attachment.id || attachment.attachmentId }, { force: true });
        const refreshedUrl = response.data?.url || (response.data?.token ? `/api/email-router-attachment?token=${encodeURIComponent(response.data.token)}` : null);
        if (refreshedUrl) download = await downloadFrom(refreshedUrl);
      }
      if (!download.ok) {
        const failure = await download.json().catch(() => ({}));
        throw new Error(failure.error || 'Attachment download is unavailable.');
      }
      const blob = await download.blob();
      recordEmailRouterTiming('attachment_open', startedAt);
      return { blob, contentType: download.headers.get('content-type') || blob.type || attachment.contentType || 'application/octet-stream' };
    } catch (error) {
      setDetailError(error?.message || 'Attachment download is unavailable.');
      return null;
    }
  }, [detail?.id]);

  const extractAttachmentText = useCallback(async (attachment) => {
    if (!detail?.id) return null;
    const startedAt = window.performance.now();
    try {
      const response = await emailRouter.attachmentText({ messageId: detail.id, attachmentId: attachment.id || attachment.attachmentId }, { force: true, cache: false });
      if (response.data?.error) throw new Error(response.data.error);
      recordEmailRouterTiming('attachment_text_extract', startedAt, response.data?.performance);
      return response.data;
    } catch (error) {
      recordEmailRouterClientMetric({ operation: 'attachment_text_extract', outcome: 'failed' });
      return { error: error?.message || 'PDF text could not be extracted.' };
    }
  }, [detail?.id]);

  const downloadAttachment = async (attachment) => {
    const downloaded = await fetchAttachment(attachment);
    if (!downloaded) return;
    try {
      const { blob } = downloaded;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = String(attachment.name || attachment.fileName || 'attachment').replace(/[\\/:*?"<>|]/g, '_').slice(0, 180);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      setDetailError(error?.message || 'Attachment download is unavailable.');
    }
  };

  const previous = () => {
    if (!cursorStack.length) return;
    const prior = cursorStack.at(-1);
    loadList({ cursor: prior, history: cursorStack.slice(0, -1), foreground: false });
  };
  const next = () => nextCursor && loadList({ cursor: nextCursor, history: [...cursorStack, currentCursor], foreground: false });
  const selectMessage = (messageId) => {
    setSelectedId(messageId);
  };
  const toggleBatchSelection = (messageId) => {
    setBatchResult(null);
    setSelectedBatchIds((current) => {
      const next = new Set(current);
      if (next.has(messageId)) next.delete(messageId); else next.add(messageId);
      return next;
    });
  };
  const routeMessages = selectedBatchIds.size
    ? messages.filter((message) => selectedBatchIds.has(message.id))
    : detail ? [detail] : [];
  const routeMessage = routeMessages[0] || detail;
  const submitRoute = async (payload) => {
    if (routeMessages.length <= 1) return submitAction(payload, routeMessage || detail);
    if (routeMessages.length > 10 || submitting) return null;
    setSubmitting(true);
    setBatchResult(null);
    const results = [];
    const startedAt = window.performance.now();
    for (const message of routeMessages) {
      try {
        const response = await emailRouter.action({ messageId: message.id, threadId: message.threadId || null, operationId: newOperationId(), ...payload });
        results.push({ messageId: message.id, subject: message.subject, ...normaliseActionResult(response.data, payload.action) });
      } catch (error) {
        results.push({ messageId: message.id, subject: message.subject, status: isLikelyUncertain(error?.message) ? 'uncertain' : 'failed', action: payload.action, message: error?.message || 'The action did not complete.' });
      }
    }
    const accepted = results.filter((result) => ['confirmed', 'draft_created', 'submitted'].includes(result.status));
    const failed = results.filter((result) => result.status === 'failed');
    const uncertain = results.filter((result) => result.status === 'uncertain');
    setBatchResult({ results, accepted: accepted.length, failed: failed.length, uncertain: uncertain.length });
    setSelectedBatchIds(new Set([...selectedBatchIds].filter((id) => !accepted.some((result) => result.messageId === id))));
    setActionResult({
      status: uncertain.length ? 'uncertain' : failed.length && !accepted.length ? 'failed' : 'draft_created',
      action: payload.action,
      message: `${accepted.length} of ${results.length} messages were accepted by the protected routing workflow.${failed.length ? ` ${failed.length} definite failure${failed.length === 1 ? '' : 's'} remain selected.` : ''}${uncertain.length ? ` ${uncertain.length} uncertain outcome${uncertain.length === 1 ? '' : 's'} require Sent Items verification.` : ''}`,
    });
    recordEmailRouterTiming('batch_route', startedAt);
    setSubmitting(false);
    return results;
  };

  useEffect(() => {
    const keydown = (event) => {
      const shortcut = emailRouterShortcut(event, { hasMessage: Boolean(detail) });
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut === 'focus_search') return searchRef.current?.focus();
      if (shortcut === 'show_shortcuts') return setShortcutsOpen(true);
      if (shortcut === 'focus_route') return routePanelRef.current?.focus();
      if (shortcut === 'archive') return openAction('archive');
      if (shortcut === 'market_report') return openAction('move_market_report');
      if (shortcut === 'trash') return openAction('delete');
      const index = messagesRef.current.findIndex((message) => message.id === selectedId);
      const nextIndex = shortcut === 'next_message'
        ? Math.min(messagesRef.current.length - 1, Math.max(0, index + 1))
        : Math.max(0, index < 0 ? 0 : index - 1);
      const nextMessage = messagesRef.current[nextIndex];
      if (nextMessage) setSelectedId(nextMessage.id);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [detail, selectedId, submitting]);
  const redirectPanel = (className = '') => <EmailRedirectPanel
    message={routeMessage}
    batchMessages={routeMessages}
    directory={directory}
    presets={presets}
    folders={routingFolders}
    actionMode={routeAction}
    onActionModeChange={setRouteAction}
    directoryLoading={directoryLoading}
    directoryError={directoryError}
    submitting={submitting}
    advisor={advisor}
    advisorLoading={advisorLoading}
    advisorError={advisorError}
    actionResult={actionResult}
    onAdvisor={loadAdvisor}
    onSubmit={submitRoute}
    panelRef={routePanelRef}
    className={className}
  />;

  return <div className="email-router-workspace">
    <PageHeader
      title="Email Router"
      status={<div className="flex flex-wrap items-center gap-2"><ResultNotice result={actionResult} compact loading={loading} unavailable={Boolean(listError)} /><EmailRouterFreshness onOpenOperations={() => setOperationsOpen(true)} />{actionResult?.filingRetryAllowed && <Button size="sm" variant="outline" onClick={retryFiling} disabled={submitting}>Retry filing only</Button>}</div>}
      actions={<>{isAdministrator && <Button size="sm" variant="outline" onClick={() => onSettingsOpenChange(true)}><Settings2 /><span className="sm:hidden">Setup</span><span className="hidden sm:inline">Routing Setup</span></Button>}<Button size="sm" variant="outline" onClick={() => setLeaveOpen(true)}><CalendarOff /><span className="sm:hidden">Leave</span><span className="hidden sm:inline">Routing Leave</span></Button><Button size="icon" variant="outline" aria-label="Email Router operations" title="Email Router operations" onClick={() => setOperationsOpen(true)}><Activity /></Button><Button size="icon" variant="outline" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={() => setShortcutsOpen(true)}><Keyboard /></Button><PageMethodology {...EMAIL_ROUTER_METHODOLOGY} /><Button variant="outline" size="icon" className="h-9 w-9" onClick={() => loadList({ cursor: currentCursor, history: cursorStack, force: true })} disabled={loading || loadingMore} aria-label="Refresh mailbox" title="Refresh mailbox">{loading || loadingMore ? <Loader2 className="animate-spin" /> : <RefreshCw />}</Button></>}
      compact
      className="mb-3"
    />
    <section className="material-panel flex min-h-[620px] flex-col overflow-hidden rounded-[var(--radius)] border border-border bg-card xl:h-[calc(100dvh-8rem)]">
      <div className="app-navigation-caption-material email-router-commandbar flex shrink-0 items-center gap-3 overflow-x-auto border-b border-border px-3 py-2">
        <Tabs value={folder} onValueChange={setFolder} className="shrink-0"><TabsList><TabsTrigger value="inbox" className={folderTabClass}><Inbox className={folderIconClass} />Inbox</TabsTrigger><TabsTrigger value="sent" className={folderTabClass}><Send className={folderIconClass} />Sent</TabsTrigger><TabsTrigger value="archive" className={folderTabClass}><Archive className={folderIconClass} />Archive</TabsTrigger><TabsTrigger value="market_report" className={folderTabClass}><Newspaper className={folderIconClass} />Market Report</TabsTrigger><TabsTrigger value="trash" className={folderTabClass}><Trash2 className={folderIconClass} />Trash</TabsTrigger><TabsTrigger value="junk" className="shrink-0 gap-1.5 border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 hover:text-red-800 data-[state=active]:border-red-600 data-[state=active]:bg-red-600 data-[state=active]:text-white"><ShieldAlert className={folderIconClass} />Junk</TabsTrigger></TabsList></Tabs>
        <span className="h-7 shrink-0 border-l border-border" aria-hidden="true" />
        <span className="shrink-0 text-[11px] font-semibold uppercase text-blue-700">Actions</span>
        <EmailMessageActions message={detail} actionResult={actionResult} actionPending={submitting} onAction={openAction} />
        {selectedBatchIds.size > 0 ? <div className="ml-auto flex shrink-0 items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-900"><span>{selectedBatchIds.size} selected for routing</span><button type="button" onClick={() => setSelectedBatchIds(new Set())} className="rounded-full p-0.5 hover:bg-sky-100" aria-label="Clear batch selection"><X className={folderIconClass} /></button></div> : null}
      </div>
      {batchResult ? <div className={`shrink-0 border-b px-3 py-2 text-xs ${batchResult.failed || batchResult.uncertain ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{batchResult.accepted} accepted · {batchResult.failed} failed · {batchResult.uncertain} uncertain. Definite failures remain selected; uncertain messages must be verified in Sent Items before any retry.</div> : null}
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        <div className="flex min-h-0 w-full flex-col border-b border-border xl:w-[340px] xl:shrink-0 xl:border-b-0 xl:border-r">
          <div className="border-b border-border p-3"><div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input ref={searchRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search sender, subject, or content" className="pl-9" /></div></div>
          <EmailMessageList messages={messages} selectedId={selectedId} selectedBatchIds={selectedBatchIds} loading={loading} loadingMore={loadingMore} error={listError} folder={folder} hasPrevious={cursorStack.length > 0} hasNext={Boolean(nextCursor)} onSelect={selectMessage} onToggleSelection={toggleBatchSelection} onPrefetch={prefetchMessage} onPrevious={previous} onNext={next} />
        </div>
        {!useDetailSheet && <><div className="min-h-0 min-w-0 flex-1 overflow-y-auto"><EmailMessageDetail message={detail} loading={detailLoading} error={detailError} actionResult={actionResult} actionPending={submitting} onAction={openAction} onFetchAttachment={fetchAttachment} onExtractAttachmentText={extractAttachmentText} onDownloadAttachment={downloadAttachment} showActions={false} /></div>{redirectPanel('w-[390px] shrink-0')}</>}
      </div>
    </section>
    {useDetailSheet && <EmailMessageSheet open={Boolean(selectedId)} onOpenChange={(open) => !open && setSelectedId(null)} message={detail} loading={detailLoading} error={detailError} actionResult={actionResult} actionPending={submitting} onAction={openAction} onFetchAttachment={fetchAttachment} onExtractAttachmentText={extractAttachmentText} onDownloadAttachment={downloadAttachment} redirectPanel={redirectPanel('border-l-0 border-t')} />}
    <EmailActionDialog open={Boolean(actionDialog)} onOpenChange={(open) => !open && setActionDialog(null)} action={actionDialog?.action} message={detail} submitting={submitting} onSubmit={submitAction} />
    <EmailRoutingLeaveDialog open={leaveOpen} onOpenChange={(open) => { setLeaveOpen(open); if (!open) loadRoutingOptions({ force: true }); }} canManageAll={isAdministrator} />
    <EmailRouterOperationsDialog open={operationsOpen} onOpenChange={setOperationsOpen} />
    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}><DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>Shortcuts are disabled while typing or while a dialog is open.</DialogDescription></DialogHeader><div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm"><kbd className={shortcutKeyClass}>J / ↓</kbd><span>Next message</span><kbd className={shortcutKeyClass}>K / ↑</kbd><span>Previous message</span><kbd className={shortcutKeyClass}>/ or S</kbd><span>Search mailbox</span><kbd className={shortcutKeyClass}>R</kbd><span>Focus routing panel</span><kbd className={shortcutKeyClass}>E</kbd><span>Archive selected message</span><kbd className={shortcutKeyClass}>M</kbd><span>Move to Market Report</span><kbd className={shortcutKeyClass}>Delete / #</kbd><span>Review move to Trash</span><kbd className={shortcutKeyClass}>?</kbd><span>Show shortcuts</span></div></DialogContent></Dialog>
    {isAdministrator && <Dialog open={settingsOpen} onOpenChange={onSettingsOpenChange}>
      <DialogContent className="grid h-[min(92dvh,58rem)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden p-0 sm:max-w-[min(96vw,92rem)]">
        <DialogHeader className="border-b border-border px-5 py-4 pr-12">
          <DialogTitle>Routing Setup</DialogTitle>
          <DialogDescription>Manage the routing directory, presets, leave rules, approved filing folders, and company routing learning.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto p-4 lg:p-5"><Suspense fallback={<p role="status">Loading routing setup…</p>}><EmailRouterSettings /></Suspense></div>
      </DialogContent>
    </Dialog>}
  </div>;
}
