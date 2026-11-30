import { createContext, useContext, useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient';
import { APP_VERSION } from '@/lib/appVersionMeta';
import { describeRelease, matchesEmbeddedBuild } from '@/lib/releaseLabel';
import receipt from '../../api/_runtime-build-receipt.json';

const ReleaseContext = createContext(null);

export function useVerifiedRelease() {
  return useContext(ReleaseContext);
}

export async function fetchReleaseLabel(signal) {
  if (!isSupabaseConfigured || signal.aborted) return null;
  const { data } = await supabase.auth.getSession();
  if (signal.aborted || !data?.session?.access_token) return null;
  const headers = { authorization: `Bearer ${data.session.access_token}` };
  if (data.session.provider_token) headers['x-fcos-fcuno-provider-token'] = data.session.provider_token;
  const response = await fetch('/api/release-label', { headers, cache: 'no-store', signal });
  return response.ok ? response.json() : null;
}

export function ReleaseLabelProvider({ children }) {
  const [release, setRelease] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timer;
    let attempts = 0;
    async function load() {
      const result = await fetchReleaseLabel(controller.signal);
      if (!active || !matchesEmbeddedBuild(result?.build, receipt)) return;
      setRelease(result);
      if (result.environment === 'production' && !result.releasedAt && ++attempts < 15) {
        timer = setTimeout(() => load().catch(() => {}), 30_000);
      }
    }
    load().catch(() => {});
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, []);
  return <ReleaseContext.Provider value={release}>{children}</ReleaseContext.Provider>;
}

export function CurrentReleaseDescription() {
  const release = useVerifiedRelease();
  const label = describeRelease(release, { development: import.meta.env.DEV });
  return label ? label : 'Release date unavailable';
}

export default function ReleaseLabel({ onOpen }) {
  const release = useVerifiedRelease();
  const [copied, setCopied] = useState(false);
  const label = describeRelease(release, { development: import.meta.env.DEV }) || `Version ${APP_VERSION}`;
  async function copy() {
    if (!release?.build || !navigator.clipboard?.writeText) return;
    await navigator.clipboard.writeText(JSON.stringify({ environment: release.environment, releasedAt: release.releasedAt || null, ...release.build }, null, 2));
    setCopied(true);
  }
  return <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground"><button type="button" onClick={onOpen} className="truncate text-left hover:underline" title="Open Version Audit Trail">{label}</button>{release?.build?.buildId && <button type="button" onClick={() => copy().catch(() => {})} className="shrink-0 hover:underline" title="Copy current build details">{copied ? 'Copied' : 'Copy'}</button>}</span>;
}
