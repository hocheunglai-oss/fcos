import { useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient';
import { APP_VERSION } from '@/lib/appVersionMeta';
import { formatReleaseLabel, matchesEmbeddedBuild } from '@/lib/releaseLabel';
import receipt from '../../api/_runtime-build-receipt.json';

export default function ReleaseLabel({ onOpen }) {
  const [release, setRelease] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timer;
    let attempts = 0;
    async function load() {
      if (!isSupabaseConfigured) return;
      const { data } = await supabase.auth.getSession();
      if (!active || !data?.session?.access_token) return;
      const headers = { authorization: `Bearer ${data.session.access_token}` };
      if (data.session.provider_token) headers['x-fcos-fcuno-provider-token'] = data.session.provider_token;
      const response = await fetch('/api/release-label', { headers, cache: 'no-store', signal: controller.signal });
      if (!response.ok) return;
      const result = await response.json();
      if (!active || !matchesEmbeddedBuild(result.build, receipt)) return;
      setRelease(result);
      if (result.environment === 'production' && !result.releasedAt && ++attempts < 15) {
        timer = setTimeout(() => load().catch(() => {}), 30_000);
      }
    }
    load().catch(() => {});
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, []);
  const date = release?.environment === 'production' && formatReleaseLabel(release.releasedAt);
  const label = release?.environment === 'staging' ? 'Protected staging' : release?.environment === 'local' || import.meta.env.DEV ? 'Local build' : date || (release?.pending ? 'Release verification pending' : `Version ${APP_VERSION}`);
  async function copy() {
    if (!release?.build || !navigator.clipboard?.writeText) return;
    await navigator.clipboard.writeText(JSON.stringify({ environment: release.environment, releasedAt: release.releasedAt || null, ...release.build }, null, 2));
    setCopied(true);
  }
  return <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground"><button type="button" onClick={onOpen} className="truncate text-left hover:underline" title="Open Version Audit Trail">{label}</button>{release?.build?.buildId && <button type="button" onClick={() => copy().catch(() => {})} className="shrink-0 hover:underline" title="Copy current build details">{copied ? 'Copied' : 'Copy'}</button>}</span>;
}
