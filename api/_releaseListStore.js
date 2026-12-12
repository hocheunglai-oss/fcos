/** Service-role storage. Authorization and evidence verification belong to the caller. */
export function createReleaseListStore(client) {
  const unwrap = ({ data, error }) => {
    if (error) throw error;
    return data;
  };
  return {
    async cursor() {
      return unwrap(await client.from('fcos_release_list_sync').select('checked_through').eq('singleton', true).single()).checked_through;
    },
    async advanceCursor(previous, next) {
      unwrap(await client.from('fcos_release_list_sync').update({ checked_through: next })
        .eq('singleton', true).eq('checked_through', previous));
    },
    async insertDiscovered(entries) {
      return unwrap(await client.from('fcos_release_list_entries')
        .upsert(entries, { onConflict:'id', ignoreDuplicates:true }).select('id'));
    },
    async listEntries() {
      return unwrap(await client.from('fcos_release_list_entries').select('*').order('created_at', { ascending: false }));
    },
    async findEntry(id) {
      return unwrap(await client.from('fcos_release_list_entries').select('*').eq('id', id).maybeSingle());
    },
    async listAcceptances() {
      return unwrap(await client.from('fcos_release_list_acceptances').select('*').order('created_at', { ascending: false }));
    },
    async updateEntry(id, expectedUpdatedAt, entry) {
      return unwrap(await client.from('fcos_release_list_entries').update(entry)
        .eq('id', id).eq('updated_at', expectedUpdatedAt).select('*').maybeSingle());
    },
    async submitAcceptance({ entryId, target, revision, evidenceFingerprint, testerId, decision, expectedUpdatedAt, notes = null }) {
      return unwrap(await client.rpc('fcos_release_list_submit_acceptance', {
        p_entry_id: entryId, p_target: target, p_revision: revision,
        p_evidence_fingerprint: evidenceFingerprint, p_tester_id: testerId,
        p_decision: decision, p_notes: notes, p_expected_updated_at: expectedUpdatedAt,
      }));
    },
  };
}
