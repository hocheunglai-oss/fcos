import { digest, isDigest, isSha, requireCondition, targets } from './contract.mjs';
import { assertPinnedDatabaseIdentity, openPinnedDatabase } from './database-connection.mjs';
import { createDatabaseCredentialIntentStore } from './database-intent.mjs';
import { githubClient } from './providers.mjs';

const identitySql = "select session_user,current_user,current_database() as database,current_setting('transaction_read_only') as read_only";
const fields = 'deployment_id,build_id,commit_sha,artifact_digest,activated_at,released_at';
const readSql = notes => `select ${fields}${notes ? ',notes' : ''} from public.fcos_release_labels where deployment_id=$1`;
const insertSql = (notes, preserveOriginal) => `insert into public.fcos_release_labels (${fields}${notes ? ',notes' : ''})
  values ($1,$2,$3,$4,$5,${preserveOriginal ? '$5' : `coalesce((select min(released_at)
    from public.fcos_release_labels where build_id=$2 and commit_sha=$3
      and released_at <= $5),$5)`}${notes ? ',$6::jsonb' : ''})
  on conflict (deployment_id) do nothing`;

// Keep the unchanged INSERT available during the short interval before the additive migration.
const notesColumnSql = `select exists(select 1 from pg_attribute
  where attrelid=to_regclass('public.fcos_release_labels') and attname='notes' and not attisdropped) as available`;

function validText(value, limit) {
  return typeof value === 'string' && value.trim() === value && value.length > 0
    && value.length <= limit && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value);
}

export function releaseAuditNotes(receipt, manifest) {
  requireCondition(receipt?.commit === manifest.candidate.sha && receipt.buildId === manifest.build.buildId
    && receipt.sourceDigest === manifest.candidate.sourceDigest, 'RELEASE_AUDIT_SOURCE_MISMATCH');
  if (receipt.releaseNotes !== undefined) {
    const { title, changes } = receipt.releaseNotes ?? {};
    const notes = { title, changes };
    requireCondition(validText(title, 120) && Array.isArray(changes) && changes.length >= 1
      && changes.length <= 12 && changes.every(change => validText(change, 350))
      // Allow space for PostgreSQL JSONB's separator whitespace.
      && Buffer.byteLength(JSON.stringify(notes), 'utf8') <= 8160, 'RELEASE_AUDIT_NOTES_INVALID');
    return notes;
  }
  // Only reviewed change categories are displayed when a release has no authored notes.
  const changes = [];
  if (manifest.paths.some(path => path.startsWith('src/'))) changes.push('Updated the FCOS workspace.');
  if (manifest.paths.some(path => path.startsWith('api/'))) changes.push('Updated FCOS server functionality.');
  if (manifest.selection.salesforce) changes.push('Promoted the reviewed Salesforce changes.');
  if (manifest.selection.database) changes.push('Applied the reviewed database changes.');
  return { title: 'FCOS update', changes: changes.length ? changes : ['Updated the FCOS application.'] };
}

function verifyRecord(row, expected, hasNotes, preserveOriginal) {
  requireCondition(row.deployment_id === expected[0] && row.build_id === expected[1]
    && row.commit_sha === expected[2] && row.artifact_digest === expected[3]
    && new Date(row.activated_at).toISOString() === expected[4]
    && Number.isFinite(Date.parse(row.released_at)) && (preserveOriginal
      ? new Date(row.released_at).toISOString() === expected[4]
      : Date.parse(row.released_at) <= Date.parse(expected[4]))
    && (!hasNotes || digest(row.notes) === digest(expected[5])), 'RELEASE_LABEL_RECORD_CONFLICT');
}

export async function publishReleaseLabelRecord({ db, expected, assertWrite, notes, preserveOriginal = false }) {
  const hasNotes = notes !== undefined;
  if (hasNotes && !preserveOriginal) {
    const { rows: [prior] } = await db.query(`select notes from public.fcos_release_labels
      where build_id=$1 and commit_sha=$2 and deployment_id<>$3 and notes is not null
      order by released_at, deployment_id limit 1`, [expected[1], expected[2], expected[0]]);
    notes = prior?.notes ?? notes;
  }
  if (hasNotes) expected = [...expected, notes];
  const select = readSql(hasNotes);
  const [existing] = (await db.query(select, [expected[0]])).rows;
  if (existing) return verifyRecord(existing, expected, hasNotes, preserveOriginal);
  await assertWrite();
  let submissionFailed = false;
  try {
    await db.query(insertSql(hasNotes, preserveOriginal),
      hasNotes ? [...expected.slice(0, 5), JSON.stringify(expected[5])] : expected);
  } catch {
    submissionFailed = true;
  }
  // A lost acknowledgement permits exact readback, never a repeated insert here.
  const [observed] = (await db.query(select, [expected[0]])).rows;
  requireCondition(observed, submissionFailed ? 'RELEASE_LABEL_SUBMISSION_UNCERTAIN' : 'RELEASE_LABEL_READBACK_MISSING');
  return verifyRecord(observed, expected, hasNotes, preserveOriginal);
}

export function releaseLabelPublisher({ manifest, approval, staged, journal, provider, controllerDirectory, env, fetchImpl = fetch }) {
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
      const { rows: [catalog] } = await db.query(notesColumnSql);
      requireCondition(typeof catalog?.available === 'boolean', 'RELEASE_AUDIT_CATALOG_UNAVAILABLE');
      let notes;
      if (catalog.available) {
        const response = await fetchImpl(new URL('/app-version.json', targets().origin), {
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
        });
        requireCondition(response.ok, 'RELEASE_AUDIT_RUNTIME_RECEIPT_UNAVAILABLE');
        notes = releaseAuditNotes(await response.json(), manifest);
      }
      await publishReleaseLabelRecord({ db, assertWrite: assertCurrent, notes,
        expected: [staged.id, staged.buildId, manifest.candidate.sha, staged.artifactDigest, facts.activatedAt] });
    } finally {
      await db.end();
    }
  };
}
