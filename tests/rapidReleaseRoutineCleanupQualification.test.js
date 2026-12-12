import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  INVOICE_ACCEPTANCE_QUALIFICATION_ID, INVOICE_ACCEPTANCE_LIVE, AUTOMATION_REPORTER_RELEASE,
  ROUTINE_CLEANUP_QUALIFICATION_ID, requireTradeFxRuntimeAdmission,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

test('routine cleanup has a separate journal identity and can qualify only the unchanged live app', async () => {
  assert.notEqual(ROUTINE_CLEANUP_QUALIFICATION_ID, INVOICE_ACCEPTANCE_QUALIFICATION_ID);
  const input = { releaseId: ROUTINE_CLEANUP_QUALIFICATION_ID, controllerSha: 'a'.repeat(40), paths: [],
    previous: INVOICE_ACCEPTANCE_LIVE, candidate: AUTOMATION_REPORTER_RELEASE.candidate,
    publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' } };
  const manifest = createManifest(input);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'production' }), /QUALIFICATION_ONLY/);
  assert.throws(() => createManifest({ ...input, paths: ['api/example.js'] }));
  assert.throws(() => createManifest({ ...input, previous: { ...input.previous, sha: 'b'.repeat(40) } }));
});
