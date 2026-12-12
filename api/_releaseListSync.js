import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createReleaseEvidenceReader } from './_releaseListEvidence.js';
import { createReleaseListStore } from './_releaseListStore.js';

function identity({ target, revision, releaseId, journalSha }) {
  return digest([target, revision, releaseId, journalSha || null]);
}

function automaticEntry(target, subject, now) {
  // Stable primary key makes overlapping scheduler reads safe without writing over edits.
  const hash = identity(target);
  const id = [hash.slice(0,8), hash.slice(8,12), '8'+hash.slice(13,16), 'a'+hash.slice(17,20), hash.slice(20,32)].join('-');
  const application = target.target === 'fcos' ? 'FCOS' : 'Salesforce';
  const topic = target.releaseId.replace(/^rapid-[a-f0-9]+-/i, '').replace(/[-_]+/g, ' ');
  const date = new Date(now).toLocaleString('en-GB', { timeZone:'Asia/Hong_Kong', dateStyle:'medium', timeStyle:'short' });
  const fallback = /^[a-f0-9]{40,}$/i.test(topic) ? 'Detected ' + date + ' HKT' : topic;
  const title = application + ' · ' + (subject || fallback);
  return { id, title, targets:[target], created_by:'release-journal', updated_by:'release-journal' };
}

export async function syncReleaseList(client, {
  store = createReleaseListStore(client), reader = createReleaseEvidenceReader(), now = Date.now(),
} = {}) {
  const cursor = await store.cursor();
  const since = Date.parse(cursor);
  if (!Number.isFinite(since) || since > now) throw new Error('Invalid release sync checkpoint');
  const verified = await reader.discover(since - 15 * 60_000);
  const known = new Set(verified.length ? (await store.listEntries()).flatMap(row => row.targets.map(identity)) : []);
  const pending = [];
  for (const target of verified) {
    const key = identity(target);
    if (known.has(key)) continue;
    known.add(key);
    pending.push(automaticEntry(target, await reader.subject(target), now));
  }
  const inserted = pending.length ? await store.insertDiscovered(pending) : [];
  await store.advanceCursor(cursor, new Date(now).toISOString());
  return { verified:verified.length, created:inserted.length };
}
