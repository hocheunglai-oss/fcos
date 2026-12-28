export const ACCOUNT_MANAGERS_METHODOLOGY = {
  title: 'Account Managers',
  description: 'How Account coverage, manager priority, GROUP propagation, notes, and synchronization work.',
  sections: [
    {
      title: 'Account coverage',
      body: 'The directory groups active Buyer, Buyer & Supplier, Broker, and GROUP Salesforce Accounts by normalized Account name. GROUP Accounts appear first. Supplier-only and inactive Accounts are excluded, while every result keeps its Account name and CL Key visible.',
    },
    {
      title: 'Manager priority',
      body: 'Each Account name may have zero to three active FCOS managers. Priority 1 is highest; drag the rows to change order. Same-name Salesforce Account records share one ordered FCOS assignment and are synchronized together.',
    },
    {
      title: 'GROUP scope',
      body: 'GROUP only saves the GROUP assignment, disables continuous inheritance, and leaves existing child assignments and Salesforce values unchanged. GROUP + children replaces direct-child assignments and Salesforce values and enables inheritance for current eligible children. GROUP note propagation is a one-time copy; child notes remain independently editable.',
    },
    {
      title: 'Synchronization and search',
      body: 'FCOS stores ordered user IDs and writes display names to Salesforce Account Manager. GROUP-family writes are all-or-none; drift and failures stay visible for retry. Search covers Account name, CL Key, GROUP relationships, Account type, manager identity, and the 255-character FCOS note.',
    },
    {
      title: 'Buyer PIC References',
      body: 'Buyer PIC References are flexible, human-maintained tables for exact active Buyer or Buyer & Supplier Salesforce Accounts. Editors may rename, reorder, add, or remove columns and rows; column inputs support text, multi-line text, checkboxes, numbers, and active FCOS Buyer or Supplier Trader references. Vessel types are independent checkbox columns and may be added or removed. Ordered Row colours rules may match an exact value in any column; the first matching rule supplies the desktop-row and mobile-card tint. Optional row headers and colours are display aids only. FCOS does not use these tables to route work, assign people, change Enquiries or STEMs, or classify vessels. Tables are stored service-side with atomic revision checks and browser access revoked.',
    },
  ],
};

export const MASTER_CONTRACTS_METHODOLOGY = {
  title: 'Master Contracts methodology',
  description: 'How FCOS preserves approved Master Contract baselines while Salesforce operates each generated delivery.',
  sections: [
    {
      title: 'Authority and approvals',
      body: 'Contract terms, allocations, immutable revisions, supplier evidence and owner approvals are authoritative in FCOS. A sensitive amendment requires supplier evidence followed by assigned-owner approval; General Managers and Administrators may override only with a recorded reason. Salesforce remains authoritative for generated Enquiries, STEMs, BDN quantities, invoices, payments and operational actuals.',
    },
    {
      title: 'Creation and synchronization',
      body: 'New records receive concurrency-safe incremental keys beginning Master_Contract_1 and Delivery_1; existing keys remain unchanged. Each selected delivery creates one Closed Won Enquiry and one Originated STEM in one all-or-none Salesforce transaction. External delivery, line and charge keys make retries idempotent. Live Salesforce differences are shown as variances and never silently rewrite the approved baseline.',
    },
    {
      title: 'Contract-wide operational inputs',
      body: 'A Master Contract has one Buyer payment term and one Supplier payment term, applied to every delivery. Port mode may use one exact port for all deliveries or different ports by delivery. Each exact port has one supply location for the contract, and that location is applied consistently to every delivery using that port. Salesforce creation stays blocked until these and all other required references are complete.',
    },
    {
      title: 'Pricing dates, market position and invoices',
      body: 'Each product uses one of three named benchmarks: S380 MOPS, S0.5 MOPS or SGO MOPS. Supplier cost and buyer sale may use different reviewed publication dates, making the intervening benchmark exposure visibly Long, Short or Matched. Exact Salesforce parties and operational references are keyword searchable; Account eligibility follows the active Buyer, Supplier or Buyer & Supplier Record Type rather than the presence of payment-term fields. Calculations retain full precision and round only Salesforce unit-price fields. Missing publications and unresolved or changed evidence fail closed, and invoice creation remains blocked until every applicable price is applied.',
    },
  ],
};

export const CASHFLOW_FORECAST_METHODOLOGY = {
  title: 'Cashflow Forecast',
  description: 'How Salesforce receivables and payables become expected daily cash movement.',
  sections: [
    {
      title: 'Purpose and scope',
      body: 'The page forecasts AR receipts and AP payments for planning; it does not post accounting entries. Payment data is reliable from 1 January 2026. FCOS classifies each STEM by actual Delivery Date, then Expected Delivery Date, then its Hong Kong Created Date when both delivery dates are absent. Earlier obligations are company-confirmed as settled and their incomplete payment fields are excluded. Currencies remain separate because this page performs no currency conversion.',
    },
    {
      title: 'Buyer receipts',
      body: 'Buyer rows use open buyer-invoice inclusion rules and the current receivable balance. FCOS starts from the buyer due date, adds the expected payment delay, and uses today when that prediction is already past before applying business-day adjustments.',
    },
    {
      title: 'Payment delay model',
      body: 'Paid history before 1 January 2026 is ignored. The model uses the exact buyer when enough samples exist, then falls back to buyer GROUP and global history. Recent payments carry more weight; model level, sample count, and confidence remain visible for review.',
    },
    {
      title: 'Supplier payments',
      body: 'Open supplier invoices are expected as full cash outflows on their contractual due date. Supplier timing is not predicted from payment history, and a blocked date moves the payment forward rather than changing its amount.',
    },
    {
      title: 'Business days and controls',
      body: 'Dates use Hong Kong time. Weekends, Singapore public holidays, US bank or public holidays, and authorized manual blocked dates move a forecast to the next available day. Only users with Cashflow settings authority may change model parameters or manual dates.',
    },
    {
      title: 'Bank reconciliation and liquidity routing',
      body: 'Finance, the General Manager and Administrators may align reviewed bank balances and CSV statement entries with exact Salesforce Payments. UBS supports USD and EUR day-to-day trading but never HKD. DBS supports USD, EUR, HKD and CNY and may carry trading, general expenses and payroll. Intesa Sanpaolo is a treasury pool for reviewed fixed-term deposits and bank guarantees, not an automatic trading route. One active operating account per currency receives forecast movements. Bank entries are matched only when currency, direction, amount, date window and bank evidence agree; suggestions always require confirmation.',
    },
    {
      title: 'Liquidity safeguards',
      body: 'Currencies are projected separately. The latest reviewed available balance is adjusted by later statement movement, routed Salesforce forecast movement and reviewed term-deposit placement or maturity. Active guarantees reduce available liquidity without inventing a cash movement. Raw bank files, account credentials and online-banking access are never stored. Bank data does not create, edit or post Salesforce, Xero or bank transactions.',
    },
  ],
};

export const GROWTH_COACHING_METHODOLOGY = {
  title: 'Growth & Coaching',
  description: 'How FCOS separates accountable development from private, equal-participant coaching.',
  sections: [
    {
      title: 'Formal development goals',
      body: 'Employees author measurable goals with a deadline and checkpoint. The Primary Manager approves each goal independently. The active General Manager is the UUID-backed reporting root and activates self-managed goals; an Advisory Manager has read-only visibility and cannot comment, approve, or complete goals. Material changes to an approved goal create a new approval revision.',
    },
    {
      title: 'Progress and completion',
      body: 'Employees record progress and evidence while managers comment and decide formal outcomes. Missed checkpoints and deadlines remain overdue. The General Manager self-completes with final evidence or records not achieved with a note. Completed Projects & Tasks items may be linked as private evidence.',
    },
    {
      title: 'Equal-participant coaching',
      body: 'Any two active users may form a coaching relationship after mutual acceptance. Private preparation remains visible only to its author; shared notes, actions, files, and decisions remain visible only to the pair. Both participants confirm closure, later corrections are append-only, and proposed actions require acceptance by the assigned participant.',
    },
    {
      title: 'Calendar, notifications, and boundaries',
      body: 'FCOS owns the coaching schedule and requests neutral Outlook events without silently overwriting conflicts. In-app notifications remain active and email categories are configurable. Coaching has no Administrator or General Manager content override and creates no ratings, compensation decisions, or Salesforce changes.',
    },
  ],
};

export const PROJECTS_TASKS_METHODOLOGY = {
  title: 'Projects & Tasks',
  description: 'How shared work, authority, progress, notifications, dependencies, and private files operate.',
  sections: [
    {
      title: 'Visibility and ownership',
      body: 'Every active FCOS user can see active projects, tasks, subtasks, comments, files, progress, and activity. The creator is the immutable owner. Only that owner or the active General Manager may assign, move, archive, restore, or manage dependencies.',
    },
    {
      title: 'Hierarchy and progress',
      body: 'Projects contain tasks; tasks may contain one level of subtasks, while standalone tasks are allowed. A leaf item derives progress from status. Parent progress is calculated from non-cancelled active children, and a parent cannot become Done while any non-cancelled child is incomplete.',
    },
    {
      title: 'Collaboration controls',
      body: 'Owners, assignees, and the General Manager may update work details. Every active user may comment, mention colleagues, follow work, and upload files. Blocked work requires a reason, circular dependencies are rejected, and revision checks return current server state instead of overwriting concurrent edits.',
    },
    {
      title: 'Repeat work and notifications',
      body: 'Project health, milestones, templates, and controlled bulk changes support recurring work while preserving each item revision. FCOS notifies assignments, mentions, relevant changes, due-today work, and overdue work once per event, excluding the actor.',
    },
    {
      title: 'Files',
      body: 'Files use private storage and short-lived access links. Approved business formats are limited to 20 MB, duplicate display names receive an incremental suffix, and archived work remains historical rather than being physically deleted.',
    },
  ],
};

export const EMAIL_ROUTER_METHODOLOGY = {
  title: 'Email Router',
  description: 'How FCOS retrieves messages and submits controlled Microsoft Graph mailbox actions.',
  sections: [
    { title: 'Mailbox data', body: 'Inbox, Sent, and Archive are read from the assigned Microsoft 365 mailbox. Message bodies and attachment bytes remain in Microsoft 365 and are fetched temporarily only when opened.' },
    { title: 'Background synchronization', body: 'While FCOS is open, the shared mailbox synchronizes every 30 seconds from every FCOS page, not only Email Router. A server-side claim prevents multiple users or browser tabs from duplicating the same Graph synchronization, while every open Email Router list refreshes after each successful heartbeat even when another session completed the shared sync. The page shows its last successful synchronization and provides a catch-up action. Microsoft Graph notifications continue to synchronize mailbox changes when no user is viewing FCOS, with scheduled maintenance as recovery.' },
    { title: 'Routing directory and presets', body: 'Administrators and the General Manager maintain ordered active-user labels, approved external contacts, groups, and case-sensitive labels. A preset family has a Standard route plus optional leave-aware versions; scheduled overrides win before priority and specificity. Manual recipient amendments clear the selected preset.' },
    { title: 'Routing leave and snapshots', body: 'Routing Leave records operational availability, not HR approval. Every authorized Email Router user manages their own periods; Administrators and the active General Manager may manage periods for any active FCOS user. A reviewed preset route is held by a server-signed snapshot for up to 60 minutes unless directory or preset configuration changes. FCOS warns, but does not block, when a chosen recipient is currently on leave.' },
    { title: 'Route Message', body: 'The fixed Route Message panel handles Forward and Redirect with ordered To, Cc, and Bcc recipients. Forward may include an introduction. Redirect shows the reviewed To and Cc recipients, keeps Bcc private, and includes the original From, To, and Cc with the original message. Reply All restores the original sender and visible original To/Cc recipients except the shared mailbox, together with the visible redirect recipients. Original Bcc recipients are never restored or exposed. Presets remain editable after selection, and any manual recipient amendment clears the preset label.' },
    { title: 'Post-action filing', body: 'Redirect defaults to Archive and Forward defaults to leaving the source in its current folder. Users may instead select an Administrator-approved Microsoft 365 folder. The selected destination is snapshotted when the action is reserved, so a later folder-setting change cannot alter reviewed work.' },
    { title: 'Submission safety', body: 'Graph submission is durable: Reserved, Draft Created, Submitted, Confirmed, Failed, or Uncertain. A 202 response is not treated as delivery. FCOS keeps the source visible until Sent Items confirms the outgoing draft, then files it. A filing failure never resends the email; an allowed retry moves only the source message. Batch routing is limited to ten reviewed messages, records each outcome independently, and never automatically retries an uncertain result.' },
    { title: 'Advisor learning', body: 'The Advisor learns company-wide only from confirmed human Forward and Redirect outcomes. It may preselect the action, recipients, or folder only when at least three similar outcomes agree and that component confidence is above 60%. Conflicting or insufficient history remains advisory. Administrators may disable learning or forget an incorrect aggregate pattern.' },
    { title: 'Content protection', body: 'Learning stores only protected sender and subject fingerprints, broad categories, attachment profiles, approved directory references, and routing choices. It never stores message bodies, MIME, recipient arrays, attachment content, or manual email addresses. HTML is sanitized; embedded images use authorized temporary endpoints; likely tracking pixels remain blocked; and remote-image trust stores only a sender domain in the current browser. PDF text extraction is transient and searchable but is not retained by FCOS.' },
    { title: 'Speed and operations', body: 'Message details are prefetched on row focus or hover, cached briefly in memory, and obsolete detail requests are cancelled. Keyboard shortcuts support navigation, search, filing, and routing focus without overriding text entry. The Operations view reports redacted Graph subscription, delta-folder, alert, route-outcome, synchronization, and client-timing health; it stores no message or recipient content.' },
  ],
};

export const MY_COMMITMENTS_METHODOLOGY = {
  title: 'My Commitments',
  description: 'How FCOS combines personal work and determines urgency.',
  sections: [
    {
      title: 'Nom B Filing',
      body: 'On desktop, open Nom B Filing → Missing to see your active Buyer Confirmations without a filed Nom B for delivery from 1 September 2026, including uninvoiced STEMs. Actual delivery date takes precedence; expected delivery is used only when actual delivery is absent. Earlier STEMs are excluded. Drop one document into its row to file it; success requires the linked document and green Received status to be verified. Undated STEMs remain in the separate policy follow-up, and verification exceptions, waivers, team controls and the existing mobile view retain their current behavior. Filing is independent of financial reporting filters, and reminder links open this workspace.',
    },
    {
      title: 'Included work',
      body: 'The page combines Projects & Tasks, Growth & Coaching, assigned Payment Collections, dispute approvals and accounting work, Hedge settlement decisions, Market evidence alerts, Email Router warnings, and operational system errors. FCOS evaluates each source using your current server-side permissions; this is a personal action view, not a privacy boundary.',
    },
    {
      title: 'Urgency order',
      body: 'FCOS evaluates dates in Hong Kong time and groups work as Needs action, Overdue, Due today, Coming seven days, Waiting for others, Later, or No due date. Overdue and decision-blocking work appears before future commitments.',
    },
    {
      title: 'Waiting for others',
      body: 'Items are placed in Waiting for others when another participant must approve, confirm, accept, or complete the next step. The source workflow remains authoritative for permissions and status changes.',
    },
    {
      title: 'Opening and refresh',
      body: 'Each row states the next action and opens the exact source record where possible. Refresh retrieves current workflow and notification state; My Commitments does not copy, settle, approve, or independently edit the underlying record.',
    },
  ],
};

export const DASHBOARD_METHODOLOGY = {
  title: 'Dashboard',
  description: 'How FCOS builds a complete, currency-safe decision view from Salesforce.',
  sections: [
    {
      title: 'Record period',
      body: 'The selected period uses actual Delivery Date when present and Expected Delivery Date otherwise. One server-side Company or GROUP search shows GROUP results first, preserves same-name Account IDs separately, and labels each identity as Buyer, Supplier, or Buyer & Supplier using lifetime exact-ID STEM activity. The same exact-identity search is available from the global command palette without preloading the Account directory. The Port or COUNTRY search keeps exact Salesforce Port identifiers or canonical country values. The Accounts directory inherits both selections and offers its own Both, Buyer, and Supplier exposure view without changing the Overview or STEM financial perspective. Supplier scope includes both line-item and extra-cost suppliers. Inactive Salesforce Accounts are excluded from every Account directory, picker, ranking, and Account Insight entry point; historical STEM financial amounts remain in scope without exposing the inactive Account as a selectable or linked identity.',
    },
    {
      title: 'Currency-safe financial calculations',
      body: 'Turnover, supplier cost, commissions, gross profit, gross margin, trends, and comparisons are calculated separately for each Salesforce currency. FCOS never combines unlike currencies. Each financial KPI has calculation evidence identifying its formula, authority, exclusions, warnings and evidence time. The pre-redesign Dashboard rule is preserved: until the parent STEM has an actual Delivery Date, financial prices and commissions use ordered quantity or the ordered-range midpoint; after delivery they use the delivered totals and BDN quantity. Supplier cost combines invoiced and eligible uninvoiced costs, and gross profit also deducts buyer and supplier broker commissions. The Gross Profit tile and monthly chart use invoice amounts where available and calculated amounts otherwise. Each current-month bar combines actual and expected deliveries, with a separate color for each. The chart shows one combined gross profit amount, MT volume, and gross margin based on the month’s combined profit and revenue. Prior-year series use actual delivery dates, and the Prior year control hides or restores them together.',
    },
    {
      title: 'EBIT and finance deductions',
      body: 'Gross Profit remains the default on every fresh Dashboard load. Enabling EBIT changes only that KPI and subtracts interest finance cost and combined bank charges from gross profit separately for each currency. FCOS applies the current company annual financing rate to every selected historical period using Actual/365: interest finance cost is the sum of each positive daily funded balance multiplied by the annual rate and divided by 365. The funded balance is cumulative actual supplier cash payments less cumulative actual buyer cash receipts. Buyer advances remain in the running balance, only the interest-bearing amount is floored at zero, partial payments change the balance on their actual dates, and a same-day supplier payment and buyer receipt incurs no interest. Salesforce cash allocations include identifiable signed refunds and reversals and exclude remittance headers, volume discounts, write-offs, commissions, Bank_Charge rows, and other non-cash adjustments from the interest cash balance. FCOS preserves the original actual prepayment Payment ID when a later invoice link appears, so that link cannot count the cash twice. A synthetic Is_Deposit allocation without the original actual funding-date linkage makes finance unavailable; FCOS never estimates the funding date or finance cost. Bank Charge combines supplier-remittance fees with recorded buyer-receipt Bank_Charge amounts. Each actual supplier remittance incurs the current USD fee for its selected company bank. A fee shared across several cash allocations is apportioned by their full remitted amounts, including allocations to STEMs outside the current Dashboard filters, so filtering cannot reassign the fee. An unknown bank or missing USD-to-STEM-currency evidence makes the affected supplier charge and EBIT unavailable; FCOS never guesses a bank or exchange rate. Buyer receipts use only their recorded Bank_Charge amounts: no receipt default is inferred, and signed refund charges net the combined total. Receipt charges do not change the buyer cash amount or the interest cash-balance timeline. A settled STEM stops at its final actual buyer receipt; open funding accrues through the current Hong Kong date. The card shows the current rate and supplier fee settings, shared revision, calculation date, both deductions, and missing-evidence count. STEMs actually delivered in 2026 may use pre-2026 cash allocations, retaining the full funding period and all reconciliation checks. Expected delivery dates alone do not qualify for this exception. Incomplete or unresolved settlement or bank-charge evidence excludes that STEM from finance results. Partial EBIT shows only verified STEMs, with their gross profit, interest finance cost, combined bank charges and coverage count; the full selection gross profit remains visible for context. If no STEM can be verified, the card shows Gross profit (before finance) and identifies EBIT as unavailable. Unknown costs are never treated as zero.',
    },
    {
      title: 'Volume statistics',
      body: 'Product volume is normalized to metric tonnes for statistics only. Litres are divided by 1,000 to KL; HSFO and VLSFO use 0.98 MT per KL, while LSMGO and other products use 0.85 MT per KL. These approximate density conversions never convert prices. Current and prior-year actual MT totals share the unified monthly chart, with product-family detail retained in its tooltip.',
    },
    {
      title: 'Completeness and navigation',
      body: 'Overview totals are shown only when FCOS has processed the complete matching scope. An incomplete Salesforce response suppresses financial totals and asks you to narrow the filters; an incomplete previous-year scope independently suppresses YoY lines. The STEMs and Account identity lists are server-paginated and sorted. Accounts merges exact-ID Buyer receivable and Supplier payable exposure by currency and computes period buyer/supplier gross profit through the same complete Dashboard calculation. Informational receivable-minus-payable net is hidden whenever either direction is incomplete and never nets currencies. Account Insight opens over the Dashboard, preserves the Account directory page, filters, exposure results, scroll and focus, and keeps a linkable URL. It loads only the selected tab, inherits the exact Dashboard period, Port, COUNTRY, country exclusion, and dispute scope, and offers an explicit Account-wide toggle. The combined Credit Statement alone carries the net-exposure risk warning. Rankings exclude the Fratelli Cosulich GROUP identity and every descendant Account resolved through the live Salesforce hierarchy.',
    },
    {
      title: 'Korea Desk scope',
      body: 'Korea Desk includes STEMs at ports in Korea and separately designated STEMs for the Singapore buyer outside Korea. Exclude Korea Desk selects the remaining STEMs, including records without a desk designation outside Korea. A manual COUNTRY selection remains geographic. The two desk choices are mutually exclusive, selecting the active choice returns to All, selecting either choice clears a manual Port or COUNTRY selection, and selecting a manual location clears the desk choice. Date, dispute, and counterparty filters remain combinable. The desk selection applies consistently to KPIs, STEMs, analytics, Accounts, Account Insight and credit statements, exports, saved views, and filter persistence; Reset clears it.',
    },
    {
      title: 'Complete XLS export',
      body: 'Export XLS uses the ordinary Dashboard selection and retrieves every server page with the active filters, submitted text search, and sort. Progress and cancellation remain visible, and FCOS does not silently download a partial result. The Excel-compatible .xls file is built and downloaded locally, keeps text literal and currency totals separate, splits oversized row sets across worksheets, and includes a Scope sheet with the filters, row count, generation time, and calculation notes. When EBIT is enabled, the export includes finance cost, EBIT, and evidence status while holding one rate revision and calculation date across every page. The Scope sheet separates full gross profit from verified gross profit, finance cost and EBIT, and records the number of verified STEMs. AI-result mode must be cleared before exporting.',
    },
    {
      title: 'Payment data reliability',
      body: 'Payment data is reliable from 1 January 2026. FCOS classifies normal payment evidence by actual Delivery Date, then Expected Delivery Date, then Hong Kong Created Date when both delivery dates are absent. Earlier obligations are company-confirmed as settled: All History retains their volume, turnover, costs and gross profit, but shows payment fields as unavailable and excludes them from balances, timing, completion and collection statistics. Buyer Credit Statement keeps its stricter actual-or-expected-delivery boundary and never admits an undated STEM through Created Date.',
    },
    {
      title: 'Buyer-leg credit statements',
      body: 'Credit Statements default to open buyer-leg exposure and include only STEMs whose Salesforce Account lookup is the selected active Account and whose actual Delivery Date, or Expected Delivery Date when actual is unavailable, is on or after 1 January 2026. This is an absolute Statement Evidence and used-credit bridge boundary: Open, Open + 12 months settled, and All history can never return an earlier delivery. A GROUP Insight shows every active hierarchy Account as a selectable label; the selected subset alone contributes STEMs, evidence, and combined exposure. The credit authority is resolved independently from the complete exact Salesforce GROUP hierarchy, so child selection never changes the full GROUP limit, used credit, or effective availability. Conflicting authority snapshots fail closed. Buyer exposure remains exact Account-ID QLIK receivables. A separate reconciliation bridge explains Salesforce GROUP used credit as buyer receivables plus included supplier Cashflow gross exposure; it de-duplicates linked Supplier Invoices or child records, excludes financial rows whose amounts are all zero, keeps currencies separate, and displays any unexplained residual instead of folding supplier exposure into buyer risk. Salesforce CL Category controls access: Individual uses only its Account limit, Group shares remaining GROUP capacity without an individual cap, and Special shares GROUP capacity subject to its special Account cap. CL_Available_Credit__c and the used-credit fields remain authoritative; FCOS shows its calculated category value only when the difference exceeds one currency unit. For an un-invoiced quantity-range STEM, the solid current-exposure line follows Salesforce QLIK midpoint quantity. FCOS calculates a separate minimum-to-maximum quantity-risk band anchored to that authoritative midpoint, and keeps the band optional and off by default. Once delivered BDN quantity is nonzero, the range collapses to actual delivered quantity. The conservative Expected Invoice Amount remains a distinct maximum-quantity estimate and is not relabelled as current Salesforce exposure. Incomplete range evidence hides only the band, not the Salesforce midpoint line. If the selected Account credit fields conflict, FCOS may use exactly one compatible, uniquely reconciling same-name lineage snapshot and duplicate-record Created Date window. Square step lines show remaining Account and GROUP exposure after actual payments, scheduled payments, or modeled receipt dates. The model reuses Cashflow payment evidence with exact Buyer, exact GROUP, then global fallback and offers Typical P50, Cautious P75, and Severe P90 recency-weighted delays inside the chart. Cautious is the company default; Administrators and the active General Manager may change it, while other users may preview another level without saving. Applicable positive limits appear in a compact legend rather than over the chart. Exposure without a contractual date remains in the final plateau. Diagnostic assumptions are available on demand and hidden by default. Statement rows can be selected and copied in the Payment Reminder detail format without sending an email. Complete live final Buyer Invoices contribute to currency-separated totals; a STEM without one remains highlighted as Not Issued in FCOS, while copied details use emphasized Expected Invoice Amount and Expected Due Date labels instead of repeating that status.',
    },
    {
      title: 'Supplier Credit Statement and payable forecast',
      body: 'Supplier Credit Statement interprets supplier credit as FCOS payable exposure. It defaults to the exact active supplier Account and open exposure; Include GROUP is optional and adds only active descendants of the ultimate Salesforce GROUP. In a GROUP Insight, the same Account label selection is shared across Both, Buyer, and Supplier views so receivable, payable, and combined exposure always use the identical subset. Issued rows use the live Supplier Invoice actual Supplier lookup, invoice amount, payable balance, due dates, and non-voided payments. A linked exact-supplier child is used only when the invoice has no conflicting actual supplier; conflicts are excluded and flagged. Uninvoiced estimates include only non-cancelled, unlinked exact-supplier line items and extra costs. Quantity precedence is delivered BDN, ordered range maximum, then ordinary ordered quantity. Fixed and per-unit buy-side costs follow Salesforce evidence, and missing prices, quantities, UOMs, or ambiguous invoice linkage suppress the affected currency total rather than becoming zero. Square step lines descend on exact Cashflow, partial-invoice, Supplier Invoice due, child Cashflow, or deterministic delivery/payment-term evidence, with unknown-date obligations retained in the final plateau. Rows may be selected and copied with currency-separated total payable exposure; estimates are labelled Expected and maximum-range rows are labelled Basis Max Qty.',
    },
    {
      title: 'AI Search',
      body: 'AI Search is optional. Its server-validated interpretation feeds the same exact Dashboard filters and complete calculation path; it does not use a separate truncated report. The selected period remains effective unless the request explicitly specifies another date range. Cancelled child records remain excluded.',
    },
    {
      title: 'Caching and refresh',
      body: 'The shell, summary, first STEM page, analytics, Account identities, and visible-page exposures load independently. Account exposure is batched for the visible page and merged locally without per-Account requests or a full Dashboard reload. Named saved views retain filter specifications in the current browser only and never store Salesforce financial records. Normal loads may reuse short targeted caches while preserving visible results during refresh. Refresh bypasses Dashboard browser and server caches only; consequential workflows continue to revalidate live Salesforce data separately.',
    },
  ],
};

export const QLIK_VALIDATOR_METHODOLOGY = {
  title: 'Dashboard and Qlik Validator Tool',
  description: 'How FCOS selects STEMs and compares calculated profit with Qlik values.',
  sections: [
    {
      title: 'Period and record scope',
      body: 'The report uses the selected year and optional month. Delivery Date is used when present; Expected Delivery Date is the fallback for STEMs without an actual delivery date.',
    },
    {
      title: 'FCOS gross profit',
      body: 'FCOS compares buyer invoicing, supplier invoicing, supplier broker commission, and buyer broker commission to derive the report gross profit. Missing financial inputs remain visible rather than being treated as zero.',
    },
    {
      title: 'Qlik comparison',
      body: 'Difference is FCOS Gross Profit less Qlik Net. A difference identifies a reconciliation item; it does not automatically establish which source is correct.',
    },
    {
      title: 'Search, detail, and export',
      body: 'Search narrows the loaded report without changing totals returned for the selected period. STEM detail supports investigation, and CSV export preserves the loaded row-level comparison.',
    },
  ],
};

export const EXCEPTION_REVIEW_METHODOLOGY = {
  title: 'Exception Review',
  description: 'How FCOS identifies finance exceptions and coordinates their resolution.',
  sections: [
    {
      title: 'Date scope',
      body: 'Actual Delivery Date takes precedence. Without it, an ETA or ETB schedule is included when its date range overlaps the selected period. PROMPT or an unusable schedule falls back to the STEM creation date converted to Hong Kong time.',
    },
    {
      title: 'Exception reasons',
      body: 'A zero or missing calculated amount prompts an invoice check. Verify the document in Salesforce before taking action. If there is no delivery, active line, active extra cost or invoice amount on either side, check STEM activity first. For those inactive STEMs, confirmed cancellation with no linked buyer or supplier documents clears the two invoice alerts. Negative profit stays visible independently. Potential Delay begins three days after the effective schedule end and requires at least one uncancelled STEM line product item.',
    },
    {
      title: 'Workflow ownership',
      body: 'Status, department, owner, priority, due date, notes, and resolution are FCOS collaboration state. Salesforce remains the financial record source; resolving or dismissing an FCOS review does not modify Salesforce invoices.',
    },
    {
      title: 'Search and finance handoff',
      body: 'Search includes STEM, buyer, vessel, port, port country, schedule type, and schedule dates. Finance handoffs are separately signed operational records and remain visible alongside the exception workflow.',
    },
    {
      title: 'Refresh and export',
      body: 'Refresh reads every page of the selected Salesforce scope and then checks workflow status. If the scan is incomplete, refresh before acting. CSV export uses the displayed Delivery / Schedule rule and the current filtered exception set.',
    },
  ],
};

export const DISPUTE_WORKFLOW_METHODOLOGY = {
  title: 'Dispute Workflow',
  description: 'How FCOS identifies parties, coordinates decisions, settles instructions, and closes a dispute.',
  sections: [
    {
      title: 'Case and party identity',
      body: 'FCOS keeps one workflow case per disputed STEM. Disputed parties are the STEM buyer and eligible supplier Accounts found on line items or extra costs, including cancelled records. Suppliers are deduplicated by Salesforce Account ID, never by display name or payment term.',
    },
    {
      title: 'Commercial decision',
      body: 'Traders prepare one outcome for each selected party. Approval confirms the commercial amount and instruction; later accounting movements do not change the approved dispute P&L unless the commercial outcome itself is revised.',
    },
    {
      title: 'Supplier payment state',
      body: 'For supplier recovery, FCOS allocates the agreed amount across source invoices and separates the amount not to pay from the amount already paid that Finance must get back. Live balances and valid payment evidence are revalidated before consequential updates.',
    },
    {
      title: 'Documents and accounting',
      body: 'Documents remain Salesforce Files linked to the exact STEM and party records. Accounting tracks instructions as Pending Accounting, Instruction Issued, Settled, or Not Required and requires evidence or a reference where the outcome has a financial effect.',
    },
    {
      title: 'Closure',
      body: 'Every added action and generated supplier instruction must be Settled or Not Required before FCOS closure. Current Salesforce dispute status and balances are checked again; external Salesforce closure is displayed without silently overwriting the FCOS audit history.',
    },
    {
      title: 'Role rules',
      body: 'Workflow Rules provides the detailed Trader, Approver, Finance, Accounting, and closure responsibilities. Methodology explains calculation and identity; Workflow Rules explains who may perform each step.',
    },
  ],
};

export const UNOFFICIAL_COMPENSATION_METHODOLOGY = {
  title: 'Unofficial Compensation',
  description: 'How FCOS combines Salesforce claims and recoveries and controls compensation changes.',
  sections: [
    {
      title: 'Balance identity',
      body: 'Salesforce remains authoritative. FCOS groups each balance by exact Account ID, Contact ID, and currency. Agreed Compensation is the positive claim; negative UOC records are displayed as positive Recovered amounts. Different currencies are never netted together.',
    },
    {
      title: 'Outstanding and deadlines',
      body: 'Outstanding equals Agreed Compensation plus the signed UOC amount. Balances above 0.005 are outstanding. The queue prioritizes overdue deadlines, then the earliest deadline and largest outstanding balance.',
    },
    {
      title: 'Controlled changes',
      body: 'Manage opens the selected Account\'s existing open and closed claims, agreed amounts, and recoveries. Open New Claim is a separate creation flow requiring an active Account, positive amount, deadline, and Salesforce PIC. Recovery Account eligibility, Product, quantity, delivered quantity, UOM, currency, and amount are re-derived from live Salesforce records immediately before creation.',
    },
    {
      title: 'Status and deletion',
      body: 'Finance, Administrators, and the General Manager may open or close an Account and Contact claim group. Salesforce updates every claim plus the Account status all-or-none and requires a reason. Only an erroneous UOC recovery may be deleted in FCOS, with explicit confirmation and an audit reason.',
    },
    {
      title: 'Dispute linkage',
      body: 'A dispute closed as UOC opened must link an open Agreed Compensation claim for the exact dispute-party Account. Approval may continue without the link, but final closure is blocked until the claim is linked and revalidated.',
    },
  ],
};

export const PAYMENT_COLLECTIONS_METHODOLOGIES = {
  collections: {
    title: 'Payment Collections',
    description: 'How FCOS prioritizes buyer collection work and controls external reminders.',
    sections: [
      {
        title: 'Case identity and status',
        body: 'Collection work is managed once per Salesforce STEM. Payment data is reliable from 1 January 2026, classified by actual Delivery Date, then Expected Delivery Date, then Hong Kong Created Date. Earlier obligations are company-confirmed as settled and never enter normal collection work. Status represents the current collection stage; reminders, calls, notes, promises, advice, payments, ownership changes, and reconciliation outcomes remain timeline events.',
      },
      {
        title: 'Dispute visibility',
        body: 'A STEM with a Salesforce Dispute Status other than No Dispute is marked in the STEM column. Active disputes use an amber indicator, closed disputes retain a neutral history indicator, and an unfamiliar status is flagged for review. The marker and dispute filter are informational and do not alter collection priority or reminder eligibility.',
      },
      {
        title: 'Needs Action priority',
        body: 'Reconciliation problems rank first, followed by overdue unverified advice, missed promises, overdue follow-ups, overdue invoices not yet contacted, and due-today or upcoming actions. Older overdue days and larger receivable balances break remaining ties.',
      },
      {
        title: 'Promises and payment advice',
        body: 'A promise requires a date and amount. Payment Advice Received requires an advice date, positive amount, verification date, and buyer reference or Salesforce document. Advice pauses reminders until verification but never proves settlement by itself.',
      },
      {
        title: 'CIA payment timing',
        body: 'A buyer receipt made on or before either the earliest available Salesforce ETA date or the actual delivery date is CIA. Open balances display Partial CIA; a live Salesforce balance satisfying its ISO-currency fully-paid rule displays Full CIA. Later receipts display Partial Payment or Full Payment. Each row shows the comparison dates, and multiple receipts are split into CIA and other-payment totals.',
      },
      {
        title: 'Reminder safety',
        body: 'Before sending, FCOS bypasses caches and revalidates the live Salesforce balance, payment evidence, reminder policy, routing, and recipient eligibility. An unresolved payment-posting difference pauses every external reminder route. Finance may allow contact for that exact exception only by recording a reason; a changed payment set or resolved exception automatically clears the override.',
      },
      {
        title: 'Settlement',
        body: 'Salesforce Receivable Balance is authoritative. Automatic closure uses the configured threshold for the STEM currency. An unconfigured currency closes only when the absolute live balance is below 0.005; overpayments also qualify. Partial payments preserve the active collection stage and remaining balance.',
      },
    ],
  },
  incoming: {
    title: 'Incoming Payments',
    description: 'How received-payment records are connected to collection work.',
    sections: [
      {
        title: 'Payment source',
        body: 'Incoming Payments displays Salesforce payment records and their linked STEM information. Payments linked directly or through a Supplier Invoice to a pre-cutoff STEM are excluded, even when the Payment record itself is dated in 2026. FCOS does not create, alter, or post Salesforce payments from this workspace.',
      },
      {
        title: 'Collection cross-link',
        body: 'When a payment belongs to a STEM with collection activity, the row shows the current collection status, handler, promise or advice, next follow-up, and related timeline state.',
      },
      {
        title: 'Posting interpretation',
        body: 'A payment record is supporting evidence. FCOS compares the previous balance less all newly detected buyer payments with the current authoritative STEM receivable balance. It distinguishes Posting pending, Partially posted, Posting mismatch, and Posting overdue after one Hong Kong business day.',
      },
      {
        title: 'Refresh',
        body: 'Refresh retrieves current incoming payments and live collection reconciliation. Duplicate payment events are prevented through stable Salesforce payment identity.',
      },
      {
        title: 'Internal report delivery',
        body: 'Internal Report opens one review-and-send surface using the current payment-created date range and keyword filter. Approved recipients and the live preview load together. FCOS rebuilds the report immediately before delivery and blocks sending if the saved recipient or template revision changed after review.',
      },
    ],
  },
  reconciliation: {
    title: 'Reconciliation Exceptions',
    description: 'How FCOS compares collection state with live Salesforce balances and payments.',
    sections: [
      {
        title: 'Authoritative balance',
        body: 'STEM Receivable Balance is the settlement authority. Payment records support matching and timing analysis; a missing balance never qualifies for automatic closure.',
      },
      {
        title: 'Automatic closure and reopening',
        body: 'FCOS automatically closes an existing case when the verified balance satisfies its ISO-currency threshold and records the previous active status. An unconfigured currency uses the strict absolute-balance rule below 0.005. A system-closed case reopens if the balance later rises; a manually closed mismatch remains an exception for review.',
      },
      {
        title: 'Exception types',
        body: 'Payment posting is Pending when no expected movement appears, Partially posted when only part appears, Mismatched when the movement differs in another way, and Overdue when an unchanged pending difference remains after one Hong Kong business day. The table shows prior balance, detected payments, expected balance, current balance, difference, and age. Other exceptions include overdue advice, manual closure with an open balance, and missing balances.',
      },
      {
        title: 'Reminder control',
        body: 'Every active posting discrepancy pauses external reminders, including broker-only routing. Finance, Administrators, and the General Manager may record a reason to allow reminders for the current issue. The exception clears only when the Salesforce balance movement matches the detected payment movement within the monetary tolerance.',
      },
      {
        title: 'Refresh behavior',
        body: 'The workspace reconciles on live refresh and through a scheduled background check. Refresh Salesforce bypasses caches and updates collection state idempotently without creating Salesforce financial records.',
      },
    ],
  },
  legacy: {
    title: 'Legacy settled data',
    description: 'A privileged, read-only audit of incomplete Salesforce payment evidence before the FCOS cutover.',
    sections: [
      {
        title: 'Company-confirmed settlement',
        body: 'Every STEM classified before 1 January 2026 is treated as settled by company confirmation. FCOS does not create historical payments, invent payment dates, change Salesforce balances, or describe stale formula values as outstanding.',
      },
      {
        title: 'Classification and visibility',
        body: 'Classification uses actual Delivery Date, then Expected Delivery Date, then Hong Kong Created Date. Buyer Credit Statement remains stricter: only actual or expected delivery on or after the cutoff can enter credit exposure. The audit is restricted to Finance, the uniquely active General Manager, and Administrators.',
      },
      {
        title: 'Audit evidence',
        body: 'Summary cards show counts only. Searchable rows cover stale buyer receivable formulas, stale supplier payable formulas, and post-cutover Payment records linked to legacy STEMs. Raw Salesforce values appear only inside row details and are labelled unreliable, not outstanding. The large zero-balance undated population remains a count rather than an itemized list.',
      },
    ],
  },
  'variable-charges': {
    title: 'Variable Charges',
    description: 'How each supplier’s costs and buyer charges are reviewed side by side with independent invoice gates.',
    sections: [
      {
        title: 'Review timing',
        body: 'For a product-bearing STEM, Review Starts is one calendar day after the Salesforce Delivery Date. If that field is blank, FCOS uses the latest BDN Delivery Date once every active product line has one. For an extra-cost-only STEM, Review Starts is one calendar day after the latest date in the ETA, ETB, ETCD, or ETD ranges. If every schedule date is missing, FCOS uses the Hong Kong Enquiry Created Date. Product workflows are due on the existing next-Hong-Kong-business-day basis; extra-cost-only cases have no workflow due date.',
      },
      {
        title: 'Live case detection',
        body: 'FCOS identifies exact supplier Account IDs from non-cancelled Salesforce line items and extra costs. A supplier is required when Account Is Agent or Is Variable is selected, or the exact STEM/supplier pair is selected manually under “Who must confirm final supplier charges?”. Account-level requirements cannot be opted out. Is Variable applies at every delivery port; a Hong Kong delivery additionally activates the Hong Kong charge rules. Salesforce remains authoritative and is re-read before every consequential action.',
      },
      {
        title: 'Paired ownership',
        body: 'Each exact supplier receives one paired work package. Supplier costs and buyer charges both default to that supplier’s resolved Supplier Trader, who may assign either side to the resolved Buyer Confirmation Trader and take it back before approval.',
      },
      {
        title: 'Review and controlled changes',
        body: 'The Supplier Leg and Buyer Leg may be completed in either order. Pending remains unresolved and blocks approval. The cost owner checks each charge, edits costs where needed and controls additions, cancellations and shared fields. The buyer-side owner checks Charge Buyer or Do Not Charge and controls permitted buyer pricing. Review notes are optional. An assigned trader may reopen their approved leg with an amendment reason and reapprove it while the related invoice has not been created: Supplier Costs lock at that exact Supplier Invoice, and Buyer Charges lock at the final Buyer Invoice. Existing product lines remain read-only in FCOS and Salesforce Files are optional supplier evidence.',
      },
      {
        title: 'Hong Kong agent charge defaults',
        body: 'For each supplier marked Is Agent on a Hong Kong supply, FCOS preselects Correct when the supplier calculation is complete for Agency Fee, Port Clearance Fee, Light Dues, Anchorage Dues and Basic Calling Cost. On the buyer side, a zero charge defaults to Do Not Charge and a positive charge defaults to Charge Buyer. Basic Calling Cost defaults to Charge Buyer even at zero. Missing inputs stay pending. Check each choice and adjust permitted amounts before approval. The active General Manager or a trader who owns both legs can choose Approve Both once per supplier. Other traders approve their own leg.',
      },
      {
        title: 'Hong Kong Basic Calling Cost bundle',
        body: 'An exact active BASIC CALLING COST on a Hong Kong STEM identifies a bunkers-only-call bundle for that exact supplier and defaults to Charge Buyer. FCOS creates the supporting supplier rows once, in this order: Agency Fee, Port Clearance Extension, Light Dues and Anchorage Dues. Agency Fee, the first port clearance and Light Dues are already included in the buyer-facing Basic Calling Cost and therefore remain USD 0 on the Buyer Leg. Agency Fee is copied from the supplier Account’s Agreed Agency Fee and Currency and is locked for review. Existing matching manual rows prevent duplicates and retain their manual lifecycle, while the same permanent bundle pricing and buyer-default rules still apply.',
      },
      {
        title: 'Port Clearance fees and extensions',
        body: 'The same underlying charge is labelled Port Clearance Fee on the Supplier Leg and Port Clearance Extension on the Buyer Leg. The Supplier Trader records the whole-number application count reported by the supplier. Each application is valid for 72 hours from its start, but FCOS never infers the count from port stay, ETD or departure duration. The locked supplier rate is HKD 58 per application. The first application is included in Basic Calling Cost; every additional application immediately updates the Buyer Leg default as a zero-margin pass-through using the reviewed row-level USD/HKD rate, even before saving.',
      },
      {
        title: 'Hong Kong anchorage dues',
        body: 'For exact Anchorage Due or Anchorage Dues charges on a Hong Kong delivery, FCOS uses the Vessel’s positive whole-number NRT and each saved arrival, departure and location in Hong Kong time. The first 12 aggregate hours are free; later time is grouped by Victoria Port or Anywhere except Victoria Port and rounded up to the next hour for each location. Supplier evidence uses the Hong Kong statutory rate: HKD 0.020 in Victoria Port or HKD 0.015 anywhere else per NRT-hour, subject to the HKD 100 minimum and final rounding down to HKD 0.10. It remains HKD-based and is also shown as a USD equivalent using the reviewed row-level rate. The Buyer Leg is calculated independently at USD 0.002 per NRT per chargeable hour for either location. The agent default uses the resulting buyer amount, including zero during free hours. One agent row receives each calculated total automatically; with multiple agents, supplier HKD allocations must match within HKD 0.10 and the buyer USD total is divided proportionally, with the cent residual on the final row. The Marine Department calculation remains verification evidence and never overwrites a differing reviewed supplier charge or an explicit Buyer Trader amendment automatically.',
      },
      {
        title: 'Hong Kong NRT, currencies and Light Dues',
        body: 'Authorized reviewers may update the shared Salesforce Vessel NRT with conflict protection; the change can reopen other statutory-charge reviews using that Vessel. For an Is Agent supplier, every Supplier Leg extra cost must use the exact Agreed Agency Fee Currency configured on that Account. FCOS preserves that native amount and its reviewed FX evidence while Salesforce remains financially authoritative in USD. The Buyer Leg and margins remain USD. Exact LIGHT DUES rows use the earliest saved Hong Kong anchorage arrival for the same supplier and always use the All other vessels category. NRT is rounded up to each 100-ton block and charged at HKD 43 per block. The arrival and category are derived, not entered separately. Light Dues included in Basic Calling Cost remain USD 0 on the Buyer Leg. All statutory calculations remain review evidence rather than automatic financial changes.',
      },
      {
        title: 'Permissions and overrides',
        body: 'Payment Collections users can view charges. Traders can edit and approve their assigned legs. The original Supplier Trader may delegate or take back an unconfirmed leg. Finance and Administrators remain read-only. On desktop, the active General Manager can edit both open legs directly, even with separate assignees. Approve Both records the GM review and verifies both revisions before confirming. The paired reason is optional. A single-leg GM override requires a reason. Trader assignments stay unchanged.',
      },
      {
        title: 'Invoice gate and later changes',
        body: 'A Supplier Invoice is blocked only until that exact supplier’s cost side is confirmed. Open the STEM in Invoice checks to see the current Salesforce result. FCOS checks again after approval. For a final Buyer Invoice, Salesforce checks that each required buyer approval still matches the current inputs and that the STEM confirmation is on. The approval can come from a different authorized reviewer. If a review becomes invalid, check the supplier and reason shown and review the changed inputs. If the check is unavailable, refresh before proceeding. Supplier costs may still be outstanding. Proformas and credit notes bypass the buyer gate. Cost-only changes do not create buyer-adjustment alerts; buyer or shared changes after invoicing remain urgent.',
      },
    ],
  },
};

export const BROKER_METHODOLOGIES = {
  commissions: {
    title: 'Broker Commissions',
    description: 'How FCOS scopes commission records, applies exchange rates, and produces reports.',
    sections: [
      {
        title: 'Record scope',
        body: 'The register is built from Salesforce broker commission and related STEM values within the selected delivery and payment filters. Search and status filters narrow the loaded register without changing source records.',
      },
      {
        title: 'Commission values',
        body: 'Buyer-side and supplier-side commission values remain attributable to their exact broker and STEM. Per-unit commission calculations use the Salesforce native quantity and native UOM. A missing UOM remains visible for review; FCOS does not infer a financial quantity from MT or approximate density conversions.',
      },
      {
        title: 'CNY conversion',
        body: 'When CNY reporting is selected, the Frankfurter USD/CNY rate is treated as the mid-rate and the bank buy rate is mid-rate multiplied by 0.998. The target-date rule and fallback rate date are included in each exported workbook.',
      },
      {
        title: 'Reports and payment state',
        body: 'Exports capture the selected register and methodology at generation time. Commission values remain available for historical commercial reporting, but payment dates and delays are unavailable for STEMs classified before 1 January 2026 using actual Delivery Date, Expected Delivery Date, then Hong Kong Created Date. Those obligations are company-confirmed settled and their incomplete historical payment fields are excluded from normal payment statistics. Payment or approval actions follow their existing authorization and evidence rules and do not arise solely from a report calculation.',
      },
    ],
  },
  archive: {
    title: 'Report Archive',
    description: 'How generated reports are retained, filtered, and downloaded.',
    sections: [
      {
        title: 'Archive scope',
        body: 'The Broker Commissions workspace defaults the archive to broker-related exports. All Reports expands the view to other report types that the user is permitted to access.',
      },
      {
        title: 'Report snapshot',
        body: 'Each archive entry represents the generated file and parameters recorded at creation time. Later Salesforce changes do not rewrite an existing archived report.',
      },
      {
        title: 'Access and management',
        body: 'Viewing, downloading, and administrative management continue to use the existing report-archive permissions. Integrating the tab into Broker Commissions does not broaden access.',
      },
      {
        title: 'Download integrity',
        body: 'Downloads use the archived file reference and authenticated server access. If the stored file is unavailable, FCOS reports the failure rather than regenerating a potentially different report silently.',
      },
    ],
  },
  configuration: {
    title: 'Broker Commission Configuration',
    description: 'How the company exchange-rate provider is controlled and applied.',
    sections: [
      { title: 'Company setting', body: 'One server-owned provider setting applies to Broker Commissions, its exports, and related calculations for every user. Browser requests cannot override it.' },
      { title: 'Management authority', body: 'Finance, Administrators, and the active General Manager may change the provider. A Save button appears only after the selection changes, and revision checks reject stale updates.' },
      { title: 'Rate treatment', body: 'FCOS uses the latest available Frankfurter USD/CNY rate on or before the applicable quarter-end date. The bank buy rate remains the mid-rate multiplied by 0.998.' },
      { title: 'Audit', body: 'Provider changes record the actor, prior provider, new provider, revision, and time without storing credentials or request payloads.' },
    ],
  },
};

export const SPECIAL_TERMS_METHODOLOGY = {
  title: 'Special Terms',
  description: 'How FCOS manages authoritative Salesforce wording and matching rules.',
  sections: [
    {
      title: 'Salesforce authority',
      body: 'Special Terms and their rules are read live from Salesforce. FCOS validates the required objects, field types, and lookup targets through Salesforce describe metadata and blocks the workspace when the schema is incompatible.',
    },
    {
      title: 'Term wording',
      body: 'Terms Text, the Confirmation special remark, and the Nomination special remark are independent Salesforce projections of the same approved Clause Bank. Terms Text always compiles as 1., 2., 3.; each remark compiles in its reviewed Numbered or Hyphen style. Markers are derived and cannot be typed into clause wording.',
    },
    {
      title: 'Clause governance',
      body: 'Every active FCOS user may update a complete Special Term or propose Clause Library wording. A wording edit in the term editor creates a new version for that term only; other terms stay pinned to their approved versions. The explicit Update shared wording everywhere action remains restricted to the active General Manager or an Administrator and retains its signed impact review. Approved and historical versions remain immutable.',
    },
    {
      title: 'Term-first workflow',
      body: 'The Special Terms list loads lightweight summaries and presents one status, one next action, and one primary button. Opening a term creates a local working copy immediately. Terms Text, Confirmation, Nomination, Matching Rules, and Preview load only for that term, use one change-reason result, and finish with Submit for approval or Approve & publish. Users may explicitly select N/A when no explanatory reason applies; FCOS then disables the reason field and records N/A. Successful actions merge their authoritative Salesforce result locally without reloading the workspace.',
    },
    {
      title: 'Clause Library',
      body: 'The separate Clause Library contains global wording maintenance, Draft administration, consolidation, retirement, and governed history. It uses server-backed paging and loads comparison details only when selected. Administrative migration queues, readiness details, rollback, downloads, and deletion remain available through filters, row actions, or Advanced tools rather than competing with the normal update path.',
    },
    {
      title: 'Equivalent-clause consolidation',
      body: 'A General Manager or Administrator may start a version-pinned consolidation only after comparing both clauses and confirming that meaning and every material qualifier are equivalent. The source remains approved while term owners prepare governed whole-term relink revisions. Live wording never changes automatically; the source can be retired only after Salesforce confirms that no live or pending reference remains, and all historical versions and assignments are retained.',
    },
    {
      title: 'Legacy migration',
      body: 'Opening a legacy term automatically prepares one complete working draft across Terms Text, both remarks, and the current rule snapshot. Exact approved matches are reused and unmatched wording becomes a Legacy Draft without changing the live term. Only genuinely ambiguous clause boundaries require manual review. Approve & publish promotes referenced Draft clauses and activates every projection and rule in one Salesforce transaction; a failure rolls back the entire publication.',
    },
    {
      title: 'Rule matching',
      body: 'A rule applies to either Buyer or Supplier and may use Account, Port, Product, and Country dimensions. Salesforce remains responsible for evaluating those combinations. Account searches always show Account name and CL Key; inactive Accounts and Products are not offered for new rules.',
    },
    {
      title: 'Priority',
      body: 'Salesforce calculates rule priority from specificity when a rule is inserted. FCOS displays but never writes that value; editing a rule replaces it atomically so the existing Salesforce trigger recalculates priority.',
    },
    {
      title: 'Controlled changes',
      body: 'FCOS revalidates Salesforce immediately, rejects stale edits, routes mutations through the Salesforce-write safety gate, uses all-or-none writes, invalidates targeted caches, and records idempotent redacted operation history. Salesforce independently rejects any direct edit that would make an active projection differ from its approved whole-term revision.',
    },
    {
      title: 'Generated documents',
      body: 'FCOS generates PDF documents from the authoritative Salesforce Terms Text only. A4 PDFs use centred Special Terms and term-name headings, numbered clauses, and a repeating letterhead; Confirmation and Nomination remarks remain separate. The Preview section and live/draft controls appear when Terms Text contains content. The layout preview estimates page breaks. Preview PDF opens the generated document in a modal with its final layout; Download PDF saves that same copy from the modal. Opening a live PDF revalidates the saved wording. Saved draft revisions may be downloaded as watermarked PDFs; unsaved edits must be saved first. Draft PDFs are review copies and cannot be used as issued documents.',
    },
    {
      title: 'Copying remarks',
      body: 'The Confirmation and Nomination copy controls place only the selected rich-text remark on the clipboard as readable plain text. Paragraphs and list items remain separated. Copying does not edit Salesforce or change an open form.',
    },
  ],
};

export const FCOS_IMPROVEMENTS_METHODOLOGY = {
  title: 'FCOS Improvements',
  description: 'How bugs and feature requests are reported, discussed, approved, and resolved.',
  sections: [
    {
      title: 'Shared visibility',
      body: 'Every active FCOS user can report a bug or propose a feature and can see every ticket, its approved history, pending proposals, comments, and private attachments. Bug reports require reproducible evidence; feature requests require a desired outcome and business value.',
    },
    {
      title: 'Controlled discussion and workflow',
      body: 'New tickets default to the active UUID-backed General Manager as accountable assignee. Comments, assignments, ticket edits, and status changes are proposals. They remain visibly Pending Approval until that General Manager approves or rejects them. Proposals created by the General Manager are applied immediately and recorded as approved. Reassignment remains available through the same controlled proposal workflow.',
    },
    {
      title: 'Status progression',
      body: 'Tickets progress through Reported, In Progress, Ready for Verification, and Closed. Rejected remains a distinct terminal outcome. Failed verification returns to In Progress, completed tickets reopen into In Progress, and rejected tickets return to Reported for reconsideration. The server validates every transition, requires reasons for exceptional moves, and rejects stale changes.',
    },
    {
      title: 'Codex collaboration',
      body: 'The ticket key is the stable reference for a later Codex task. Codex may inspect a ticket and propose a comment or status change through the local helper, but cannot approve its own proposal. The General Manager remains the decision authority.',
    },
    {
      title: 'Files and audit',
      body: 'Attachments are stored in a private Supabase bucket and opened through short-lived links. Operational events are added to the Universal Audit Trail using redacted metadata; ticket descriptions, comments, file names, and file contents are not copied into audit records.',
    },
  ],
};

export const SETTINGS_METHODOLOGIES = {
  my: {
    title: 'My Settings',
    description: 'How personal FCOS workspace preferences are synchronized and applied.',
    sections: [
      {
        title: 'Personal scope',
        body: 'Light appearance is the company default. You may still choose Follow system or Dark for your account. Appearance mode, glass intensity, sidebar behavior, table density, navigation order, hidden navigation items, and STEM document filtering synchronize across devices without changing another user’s workspace or granting access to a module.',
      },
      {
        title: 'Cross-browser synchronization',
        body: 'FCOS stores the latest saved preferences against your active user account. Browser storage is retained only as an offline cache and is imported once when no server preference exists.',
      },
      {
        title: 'Navigation and refresh',
        body: 'Returning to a recently opened page reuses its user-specific browser snapshot. Operational data stays fresh for three minutes, collaboration data for 30 seconds, and reference data for 10 minutes. Moderately older data opens immediately and refreshes in the background; the Refresh button always bypasses browser and server caches. Saves and other successful changes invalidate affected browser snapshots, while approval, payment, email, document, and closure checks continue to validate live server data.',
      },
      {
        title: 'Save and conflicts',
        body: 'A Save button appears only after this section changes. Revision checks reject an older browser save if the same preferences were updated elsewhere, allowing the current server version to be reviewed before retrying.',
      },
    ],
  },
  people: {
    title: 'People & Access',
    description: 'How FCOS users, permissions, capabilities, and reporting lines are controlled.',
    sections: [
      {
        title: 'Permission groups',
        body: 'Assign one or more permission groups to a person. Access granted by any assigned group is combined; an unchecked permission does not cancel another group’s grant. Where access has levels, the highest granted level applies. Effective Access shows which groups supply each permission. Organizational roles and privileged Administrator or General Manager designations remain separate.',
      },
      {
        title: 'Safe changes',
        body: 'Edit groups and memberships with explicit Save and Cancel controls. Review affected people before saving group-wide changes. Concurrent edits must be refreshed before retrying. Existing personal permissions are preserved in labelled legacy groups. A group with members must be reassigned before deletion; the full history remains in Audit Trail.',
      },
      {
        title: 'Reporting lines',
        body: 'Primary Manager links define the formal management chain. Advisory Managers are read-only participants in development goals. The active UUID-backed General Manager is the hierarchy root and requires neither manager assignment.',
      },
      {
        title: 'Internal modules only',
        body: 'FCOS is the only application in this workspace. Obsolete external Application Access controls are not editable, while historical portal events remain available in the Audit Trail.',
      },
    ],
  },
  'email-delivery': {
    title: 'Email Delivery',
    description: 'How Microsoft Graph mailboxes are registered and assigned to FCOS email purposes.',
    sections: [
      {
        title: 'Graph-only delivery',
        body: 'Every FCOS email purpose uses one approved Microsoft 365 mailbox through Microsoft Graph and Vercel OIDC. Workflow requests cannot supply or replace the sender address.',
      },
      {
        title: 'Purpose assignments',
        body: 'Each enabled purpose has exactly one active mailbox. Administrators may amend several assignments, enter one audit reason, and save them in one transaction. If any selected route is stale or invalid, no assignment in the batch changes.',
      },
      {
        title: 'Configuration boundary',
        body: 'Mailbox addresses and purpose assignments are non-secret server settings. Tenant and application credentials remain protected in Vercel, while Exchange administrators control mailbox-scoped authorization.',
      },
    ],
  },
  finance: {
    title: 'Finance',
    description: 'How company interest, supplier-remittance fees, and recorded buyer-receipt charges control Dashboard EBIT.',
    sections: [
      {
        title: 'Company finance settings',
        body: 'Annual financing rate (%) and the UBS and DBS supplier-remittance fees are company settings used by Dashboard EBIT. The rate accepts 0 to 100 and each USD fee accepts 0 to 1,000,000, all with at most two decimal places. Initial defaults are 5.00%, UBS USD 10, and DBS USD 15. Current settings apply to historical Dashboard selections, so a saved change recalculates them rather than preserving values from the selected period.',
      },
      {
        title: 'Calculation effect',
      body: 'The Dashboard uses Actual/365 and actual Salesforce cash allocations to calculate the daily funded balance for each STEM and currency. Funding is cumulative supplier cash paid less cumulative buyer cash received; advances stay in the running balance and only a positive balance bears interest. Bank Charge combines two sources. Each actual supplier remittance incurs the saved UBS or DBS USD fee, allocated proportionally across every cash allocation in the remittance, including STEMs outside the active filters. A missing bank or required USD conversion withholds the affected supplier charge and EBIT; FCOS does not infer either. Actual buyer receipts add only recorded Bank_Charge amounts; a receipt has no default charge, signed refunds net their recorded charges, and these charges never change the interest cash balance. For STEMs actually delivered in 2026, pre-2026 cash allocations are included from their original dates when all evidence checks pass. Expected dates alone do not qualify. Missing or unresolved evidence withholds the affected finance result instead of recording zero.',
      },
      {
        title: 'Permissions, revision, and refresh',
        body: 'Existing Finance settings managers, Administrators, and the General Manager may save the rate and both bank fees. Dashboard users without management access can read them. The initial company defaults are UBS USD 10 and DBS USD 15 per actual supplier remittance; current values also apply to historical selections. Every save validates bank fees from USD 0 to 1,000,000 with at most two decimal places, writes all three values under the revision that was loaded, rejects a stale concurrent edit, appends server audit history, and invalidates Dashboard finance results so one calculation cannot mix revisions.',
      },
    ],
  },
  ai: {
    title: 'AI Models',
    description: 'How FCOS selects models and reports usage without weakening workflow permissions.',
    sections: [
      {
        title: 'Purpose separation',
        body: 'Dashboard Search, Market Assistant, and Email Router Advisor use the same selection, status, token, cost, and last-used format while retaining independent models, usage totals, and management permissions.',
      },
      {
        title: 'Data minimization',
        body: 'Dashboard interpretation sends only the natural-language request. Hedge and Email Router assistants receive only the minimum server-prepared context needed for their advisory response. Secrets and Salesforce identifiers are excluded.',
      },
      {
        title: 'Advisory boundary',
        body: 'AI output never grants access or performs a mail, accounting, settlement, or Salesforce action. Existing server validation and human confirmation remain authoritative.',
      },
    ],
  },
  updates: {
    title: 'FCOS Updates',
    description: 'How release changes are prepared and sent as controlled internal communications.',
    sections: [
      { title: 'Independent workflow', body: 'FCOS Updates has its own queue, batches, sent history, and skipped items. It is separate from user-access administration because release communication does not change permissions.' },
      { title: 'Release notes', body: 'The queue imports verified Production release notes using their Hong Kong go-live date and time. Earlier numbered releases and prior delivery records remain available.' },
      { title: 'Draft and send authority', body: 'Administrators and the General Manager may draft and save. Only the active UUID-backed General Manager may send, and sending remains a deliberate action separate from saving.' },
      { title: 'Recipients and delivery', body: 'A send snapshots active FCOS users and reserves one Microsoft Graph delivery per recipient. Failed and uncertain attempts remain visible for controlled review without automatic duplication.' },
    ],
  },
  health: {
    title: 'System Health',
    description: 'How live service status and provider monitoring should be interpreted.',
    sections: [
      { title: 'Visible to every active user', body: 'All active FCOS users may inspect current service status, operational KPIs, provider links, and connection details. This visibility does not grant configuration or provider-dashboard write access.' },
      { title: 'Status meaning', body: 'Health states combine direct probes and provider telemetry. Monitoring unavailable is distinct from Online; missing or failed telemetry is never presented as healthy.' },
      { title: 'Connection order', body: 'The Connection Checklist uses a target-locked and version-approved CLI first, a verified purpose-built API or connector second, and Chrome only as the final fallback. Every layer must match the exact non-secret account, team, project, repository, organization, environment and permission scope before use. DEVEE is the only Salesforce development/source environment. Each reviewed change manifest is deployed and verified in DEVEE, the complete current DEVEE-owned source is mirrored byte-for-byte to `ivanyk20/fcbhk`, and that same manifest is promoted to QAT and then Production—never in another order. Salesforce source is normalized to LF before testing. New schema uses a small bootstrap with relevant-test selection, followed by one complete local-test gate per environment. Successful validation and deployment job IDs remain bound to the exact source-tree hash, so an interrupted or downstream-failed promotion resumes at the unfinished environment instead of repeating successful DEVEE or QAT suites. A source-tree change restarts at DEVEE; application, documentation, or orchestration-only changes do not. Shared publication requires a fresh successful DEVEE deployment proof bound to the exact complete source-tree hash and the isolated `hocheunglai-oss` GitHub identity; QAT and Production are never independent mirror sources. Mirror branches use an exact remote-head lease, and GitHub must map both commit author and committer to the pinned `hocheunglai-oss` account ID. Chrome authentication uses Otto for FCOS and Salesforce DEVEE/QAT, Vincent for Salesforce Production, or `Otto` only for the shared Salesforce repository, followed by API or CLI reverification. FCOS records only these non-secret profile names and never browser credential or passkey material.' },
      { title: 'Durable isolation', body: 'GitHub uses its provider-supported secure store under an ignored repo-local config root. Vercel and Supabase use pinned project CLIs, dedicated non-synchronizing macOS Keychain items, and repo-local target pins. Salesforce does not expose an alternate authorization home, so FCOS retains its protected host session while isolating the target-org pin and revalidating the production organization live.' },
      { title: 'Signed secret-safe records', body: 'The workstation runs provider checks in parallel, sanitizes their output through the shared connection policy, signs the result with a dedicated Ed25519 key, and publishes it to a service-only immutable Supabase table. System Health and the Universal Audit Trail expose only fixed status fields, safe identifiers, versions, permission names, latency, lifecycle warnings, timestamps, and revisions; tokens, CLI output, passwords, and credential material are excluded.' },
      { title: 'Non-sending checks', body: 'Email health verifies configuration and Microsoft token exchange without sending a message. Mailbox-scoped send authorization is conclusively confirmed only by an actual controlled delivery.' },
    ],
  },
  audit: {
    title: 'Audit Trail',
    description: 'How FCOS presents redacted operational and security history.',
    sections: [
      {
        title: 'Event scope',
        body: 'The trail combines supported administrative, collaboration, workflow, access, and external-action events. Source workflow records remain authoritative for full business context.',
      },
      {
        title: 'Redaction',
        body: 'Audit records retain actor, action, target type, timing, result, and safe metadata while excluding secrets, email bodies, recipient addresses, coaching content, private notes, and file contents.',
      },
      {
        title: 'Immutability and attribution',
        body: 'Events are append-only operational history. Later corrections create new events rather than changing prior attribution.',
      },
      {
        title: 'Search and retention',
        body: 'Filters narrow the available audit history for investigation. Absence from a filtered view does not mean the underlying business record or provider log was deleted.',
      },
    ],
  },
};
