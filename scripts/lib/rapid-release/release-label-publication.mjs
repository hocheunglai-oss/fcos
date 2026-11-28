import { digest, isDigest, isSha, requireCondition } from './contract.mjs';
import { assertPinnedDatabaseIdentity, openPinnedDatabase } from './database-connection.mjs';
import { createDatabaseCredentialIntentStore } from './database-intent.mjs';
import { githubClient } from './providers.mjs';

const identitySql = "select session_user,current_user,current_database() as database,current_setting('transaction_read_only') as read_only";
const fields = 'deployment_id,build_id,commit_sha,artifact_digest,activated_at,released_at';
const readSql = `select ${fields} from public.fcos_release_labels where deployment_id=$1`;
const insertSql = `insert into public.fcos_release_labels (${fields})
  values ($1,$2,$3,$4,$5,coalesce((select min(released_at)
    from public.fcos_release_labels where build_id=$2 and commit_sha=$3
      and released_at <= $5),$5))
  on conflict (deployment_id) do nothing`;

function verifyRecord(row, expected) {
  requireCondition(row.deployment_id === expected[0] && row.build_id === expected[1]
    && row.commit_sha === expected[2] && row.artifact_digest === expected[3]
    && new Date(row.activated_at).toISOString() === expected[4]
    && Number.isFinite(Date.parse(row.released_at)) && Date.parse(row.released_at) <= Date.parse(expected[4]),
  'RELEASE_LABEL_RECORD_CONFLICT');
}

export async function publishReleaseLabelRecord({ db, expected, assertWrite }) {
  const [existing] = (await db.query(readSql, [expected[0]])).rows;
  if (existing) return verifyRecord(existing, expected);
  await assertWrite();
  let submissionFailed = false;
  try {
    await db.query(insertSql, expected);
  } catch {
    submissionFailed = true;
  }
  // A lost acknowledgement permits exact readback, never a repeated insert here.
  const [observed] = (await db.query(readSql, [expected[0]])).rows;
  requireCondition(observed, submissionFailed ? 'RELEASE_LABEL_SUBMISSION_UNCERTAIN' : 'RELEASE_LABEL_READBACK_MISSING');
  return verifyRecord(observed, expected);
}

export function releaseLabelPublisher({ manifest, approval, staged, journal, provider, controllerDirectory, env }) {
  return async facts => {
    requireCondition(facts.manifestHash === digest(manifest) && facts.deploymentId === staged.id
      && /^dpl_[A-Za-z0-9]+$/.test(staged.id) && facts.buildId === staged.buildId && isDigest(staged.buildId)
      && isSha(manifest.candidate.sha) && isDigest(staged.artifactDigest)
      && Number.isFinite(Date.parse(facts.activatedAt))
      && new Date(facts.activatedAt).toISOString() === facts.activatedAt, 'RELEASE_LABEL_SCOPE_CHANGED');
    const token = env.FCOS_RAPID_RELEASE_LABELS_DB_ACCESS_TOKEN;
    const ownerToken = env.FCOS_RAPID_RELEASE_LABELS_GH_OWNER_TOKEN;
    requireCondition(env.GITHUB_ACTIONS === 'true' && token && ownerToken && env.FCOS_RAPID_DATABASE_CA,
      'RELEASE_LABEL_PROTECTED_CREDENTIAL_REQUIRED');

    async function assertCurrent() {
      await provider.verifyApproval(approval, { manifest, staged });
      await journal.assertNoUnresolvedOtherRelease();
      await provider.assertOwnership({ phase: 'promote' });
      const live = await provider.currentProduction();
      requireCondition(live.id === staged.id && live.sha === manifest.candidate.sha
        && live.buildId === staged.buildId && live.artifactDigest === staged.artifactDigest,
      'RELEASE_LABEL_PRODUCTION_MOVED');
    }
    await assertCurrent();
    const credential = { kind: 'supabase_management', token };
    const intentStore = await createDatabaseCredentialIntentStore({ credential, directory: controllerDirectory,
      source: { sha: manifest.controllerSha }, purpose: 'rapid_release_label_publication', github: githubClient({ token: ownerToken }) });
    const { db, connection } = await openPinnedDatabase({ credential, intentStore, caFile: env.FCOS_RAPID_DATABASE_CA });
    try {
      const native = (await db.query(identitySql)).rows[0];
      assertPinnedDatabaseIdentity(native, connection, { readOnly: false });
      await db.query("set lock_timeout = '5s'; set statement_timeout = '15s'");
      await publishReleaseLabelRecord({ db, assertWrite: assertCurrent,
        expected: [staged.id, staged.buildId, manifest.candidate.sha, staged.artifactDigest, facts.activatedAt] });
    } finally {
      await db.end();
    }
  };
}
