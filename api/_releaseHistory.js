// Keyset pagination avoids the provider's row limit and avoids skipping rows when
// a new release is inserted while the history is being read.
export async function readReleaseHistory(client, { verifiedNotesOnly = false } = {}) {
  const history = [];
  let cursor = null;
  try {
    for (;;) {
      let query = client.from('fcos_release_labels').select('deployment_id,build_id,commit_sha,released_at,notes')
        .order('released_at', { ascending: false }).order('deployment_id', { ascending: false }).limit(200);
      if (cursor) query = query.or(`released_at.lt.${cursor.released_at},and(released_at.eq.${cursor.released_at},deployment_id.lt.${cursor.deployment_id})`);
      const { data, error } = await query;
      if (error || !Array.isArray(data)) return null;
      for (const row of data) {
        if (!/^dpl_[A-Za-z0-9]+$/.test(row.deployment_id) || !/^[0-9T:.+Z-]+$/.test(row.released_at) || !Number.isFinite(Date.parse(row.released_at))) return null;
        const hasNotes = typeof row.notes?.title === 'string' && row.notes.title.trim()
          && Array.isArray(row.notes.changes) && row.notes.changes.length
          && row.notes.changes.every(change => typeof change === 'string' && change.trim());
        if (verifiedNotesOnly && !hasNotes) continue;
        const notes = hasNotes ? row.notes : { title: 'FCOS update', changes: ['Released an FCOS application update.'] };
        const entry = { buildId: row.build_id, commit: row.commit_sha, releasedAt: row.released_at, title: notes.title, changes: notes.changes };
        history.push(verifiedNotesOnly ? { ...entry, deploymentId: row.deployment_id } : entry);
      }
      if (data.length < 200) return history;
      const next = data[data.length - 1];
      if (cursor && next.released_at === cursor.released_at && next.deployment_id === cursor.deployment_id) return null;
      cursor = next;
    }
  } catch { return null; }
}
