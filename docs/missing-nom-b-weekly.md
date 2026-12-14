# Weekly Missing Nom B report

Every Monday at 11:00 Hong Kong time, FCOS prepares one report and emails the same summary to the verified buyer-trader roster. The email links to the saved, signed-in snapshot for that Monday. The report starts with STEMs created at or after 1 November 2026 00:00 HKT. Earlier STEMs and their reminders never enter the weekly report.

## Reading the report

- The backlog is captured on Monday. Weekly activity uses the prior Monday through Sunday, with 1 November as the earliest possible activity date.
- A required Nom B becomes overdue at the end of the third Hong Kong business day after STEM creation. **Overdue (Delivered)** is the red subset of open overdue cases that have a valid actual delivery date.
- Current backlog belongs to the current trader. The on-time denominator is the cases due that week for which deadline ownership and filing evidence can be established. Date or ownership gaps are exposed separately. A late transfer never assigns a past deadline result to the new owner. If the active confirmation changed after the deadline and no complete historical evidence exists, the report cannot reconstruct that owner.
- A completed FCOS filing can be dated through its verified upload evidence and exact Salesforce version. A currently present Nom B without reliable historical evidence still clears the current backlog, but doesn't create an invented filing date. Historical backlog trend points without a saved snapshot have gaps.
- Reminder counts use confirmed sends in the existing individual reminder ledger and its saved recipient. The weekly digest itself is not an individual reminder. If the individual scanner is behind, the email and report explain incomplete reminder coverage.
- Cancelled STEMs and explicit approved waivers are excluded from overdue scoring. Unresolved assignments are shown separately. The digest roster is derived from Salesforce Buyer Confirmations and verified active FCOS profiles, not from customer contacts or from the subset of traders with a reportable case that week.

## Staging and activation

Deploy the additive weekly snapshot and delivery migration through the approved database release procedure. Verify server-only grants, the snapshot membership boundary, and the dedicated `missing_nom_b_weekly` Graph sender. The migration copies the existing reminder mailbox only when it is active and verified. Verify the roster against live, pinned identities using read-only checks before enabling.

Staging must stay read-only against live systems. Use a disposable datastore and capture transport for fixture sends, including duplicate scheduler runs, uncertainty, reassignment, public holidays, previous-cohort exclusion and the exact snapshot link. In protected staging, verify the authenticated desktop route and denial for unpromoted cron requests without allowing that deployment to run the live scheduler.

Set `FCOS_ENABLE_MISSING_NOM_B_WEEKLY=true` in the exact approved Production release only after readiness. Native cron starts at 03:00 UTC Monday and revisits the scheduled window to finish pending recipient batches. It cannot forward from an unpromoted deployment. The first accepted snapshot freezes the report and its recipient list. A send must finish its original claim. Failed sends and uncertain outcomes are held for operator readback, never automatically sent again. The existing per-STEM reminder job is independent.

### Review recipients before enabling delivery

Review each proposed recipient for team-wide access, including all historical reports. A matched name, a customer assignment or an editable Salesforce field cannot grant this access by itself. After authorization, configure the server-only variable `FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES` with comma-separated, unique lowercase SHA-256 digests. For each reviewed pair hash the UTF-8 bytes of `JSON.stringify([user_id,email.trim().toLowerCase()])`, using the exact FCOS profile ID. Keep the private roster out of the repository. Recheck the roster in a dry run before enabling email separately.

The worker takes the intersection of those pairs and current eligible traders for publication and delivery. A changed ID or email requires fresh review. Missing or invalid configuration, or no remaining match, stops publication and claims. Additional matches are counted as `heldRecipients` and cannot join automatically. Scoring still covers the whole team. History follows the latest published roster and existing active-account checks. Removing a digest alone does not revoke an already published membership immediately.
