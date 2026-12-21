import { weeklyReminderSummary, weeklyScoringSummary } from '../shared/nomBWeeklyCoverage.js';
import { createHash, randomUUID } from 'node:crypto';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { isExternalActionEnabled } from './_externalActionGates.js';
import { currentDeploymentRequestSafety } from './_deploymentReadOnly.js';
import { createMissingNomBGateway, isCancelledStem, resolveMissingNomBOwner } from './_missingNomB.js';
import { activeNomBConfirmation, nomBDate, nomBToday } from './_dashboardNomBPolicy.js';
import { resolveGraphEmailSender } from './_graphEmail.js';
import { sendOperationalMail } from './_operationalMail.js';
import { deploymentHeader, marketCronDeploymentId } from './_marketCronIngress.js';

export const NOM_B_REPORT_FROM = '2026-11-01';
const FIRST_MONDAY = '2026-11-02';
const START = '2026-10-31T16:00:00.000Z';
const DAY = 86_400_000;
const PURPOSE = 'missing_nom_b_weekly';
const ORIGIN = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).origin;
const SNAPSHOTS = 'missing_nom_b_weekly_snapshots';
const DELIVERIES = 'missing_nom_b_weekly_deliveries';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const lowerEmail = v => String(v || '').trim().toLowerCase();

const normalizeTrader = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const reportTraders = [
  { name: 'Kelvin Zeng', login: 'kelvin@cosulich.com.hk', aliases: ['kz','kelvin zeng'] },
  { name: 'Mayshen Yu', login: 'mayshen@cosulich.com.hk', aliases: ['my','mayshen yu'] },
  { name: 'Long Vu', login: 'long@cosulich.com.hk', aliases: ['lv','vu huu long','long vu'] },
  { name: 'Hainam Nguyen', login: 'nam@cosulich.com.hk', aliases: ['nn','nguyen hai nam','hainam nguyen'] },
  { name: 'Ken Ito', login: 'ken@cosulich.com.hk', aliases: ['ken ito'] },
];

function reportDisplayProfile(profile) {
  const display = reportTraders.find(trader => trader.login === lowerEmail(profile?.email));
  return display ? { ...profile, full_name: display.name } : profile;
}

// A confirmed display identity can attribute a Buyer Confirmation in the
// report. Filing permissions and email recipients use their existing resolver.
export function weeklyNomBReportAssignment(fact, directory, pendingTraders = []) {
  const original = fact.assignment;
  if (original?.profile) return { ...original, profile: reportDisplayProfile(original.profile) };
  if (!activeNomBConfirmation(fact.nomination)) return original;
  const sourceName = String(fact.nomination.Buyer_Supplier_Trader__c ?? '').trim().replace(/\s+/g, ' ');
  if (!sourceName) return original;
  const label = normalizeTrader(sourceName);
  const display = reportTraders.find(trader => trader.aliases.includes(label));
  const email = display?.login || lowerEmail(fact.nomination.BT_ST_Email_Address__c);
  const matches = directory.filter(profile => profile.active === true && lowerEmail(profile.email) === email);
  if (display && matches.length === 1) return { status: 'resolved', profile: reportDisplayProfile(matches[0]) };
  if (!matches.length && EMAIL.test(email)) {
    const pending = pendingTraders.filter(person => lowerEmail(person.email) === email
      && (display || normalizeTrader(person.full_name) === label));
    if (pending.length === 1 && UUID.test(pending[0].id)) {
      // A pending grant confirms who owns the case, without creating a profile
      // for filing, deadline scoring, or the email-delivery roster.
      return {
        ...original,
        pendingTrader: { id: 'pending-fcuno:' + pending[0].id, full_name: display?.name || sourceName },
      };
    }
  }
  // Keep confirmed ownership visible without treating a name or shared mailbox
  // as a verified FCOS account, or using it to verify deadline ownership.
  return {
    ...original,
    reportedTrader: { id: 'salesforce-trader:' + label, full_name: display?.name || sourceName },
  };
}

const epoch = v => typeof v === 'string' ? Date.parse(v) : NaN;
const day = (s, offset = 0) => new Date(epoch(s + 'T00:00:00Z') + offset * DAY).toISOString().slice(0, 10);
const monday = v => DATE.test(v || '') && nomBDate(v) && v >= FIRST_MONDAY && new Date(v + 'T00:00:00Z').getUTCDay() === 1;
const instant = (s, time = '00:00:00') => new Date(epoch(s + 'T' + time + '+08:00')).toISOString();
const windowed = (value, from, to) => epoch(value) >= epoch(from) && epoch(value) < epoch(to);
const fail = (code, message, status = 503) => Object.assign(new Error(message), { code, status, expose: status < 500 });
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

// Weekday general holidays from the Hong Kong Government gazettes for 2026/27.
// A year without a verified calendar fails closed instead of guessing deadlines.
const HOLIDAYS = {
  2026: '01-01 02-17 02-18 02-19 04-03 04-06 04-07 05-01 05-25 06-19 07-01 10-01 10-19 12-25',
  2027: '01-01 02-08 02-09 03-26 03-29 04-05 05-13 06-09 07-01 09-16 10-01 10-08 12-27',
};

export function nomBWeeklyDeadline(createdAt) {
  if (!Number.isFinite(epoch(createdAt))) return null;
  const created = nomBToday(new Date(createdAt));
  let working = 0;
  for (let offset = 1; offset <= 20; offset += 1) {
    const date = day(created, offset);
    const holidays = HOLIDAYS[date.slice(0, 4)];
    if (!holidays) throw fail('NOM_B_WEEKLY_CALENDAR_MISSING', 'Hong Kong holiday coverage is missing.');
    if ([0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay()) || holidays.split(' ').includes(date.slice(5))) continue;
    if (++working === 3) return instant(date, '23:59:59.999');
  }
  throw fail('NOM_B_WEEKLY_CALENDAR_INVALID', 'Could not establish the filing deadline.');
}

function indexed(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const value = key(row);
    const group = map.get(value) || [];
    group.push(row);
    map.set(value, group);
  }
  return map;
}

function stats(traderId, name) {
  return { traderId, name, missing: 0, overdue: 0, overdueDelivered: 0, filed: 0, onTime: 0, due: 0, remindersWeek: 0, remindersTotal: 0 };
}

export function buildNomBWeeklySnapshot({ week, asOf, facts, reminders, roster, prior, scanThrough, profileForReminder = () => null }) {
  if (!monday(week) || !Number.isFinite(epoch(asOf))) throw fail('NOM_B_WEEKLY_INVALID_DATE', 'The weekly report date is invalid.', 400);
  const periodStart = [day(week, -7), NOM_B_REPORT_FROM].sort().at(-1);
  const periodEnd = day(week, -1);
  const from = instant(periodStart), to = instant(week);
  const traders = new Map(roster.map(row => [row.user_id, stats(row.user_id, row.name)]));
  const unassigned = stats('unassigned', 'Unassigned');
  const totals = stats('total', 'Total');
  function trader(profile) {
    if (!profile?.id) return unassigned;
    if (!traders.has(profile.id)) traders.set(profile.id, stats(profile.id, profile.full_name || 'Former trader'));
    return traders.get(profile.id);
  }
  function count(row, field) {
    row[field] += 1;
    totals[field] += 1;
  }

  const cases = [];
  const scoringCoverage = { missingTime: 0, missingOwner: 0, missingBoth: 0, outsidePeriod: 0 };
  const eligible = facts.filter(f => !isCancelledStem(f.stem) && windowed(f.stem.CreatedDate, START, asOf));
  // Relevant confirmed sends can outlive an open case, so the source cohort
  // must retain all STEM IDs, including records subsequently cancelled.
  const cohort = new Set(facts.filter(f => windowed(f.stem.CreatedDate, START, asOf)).map(f => f.stem.Id));
  const sentToSnapshot = reminders.filter(r => r.status === 'Sent' && cohort.has(r.stem_id) && windowed(r.sent_at, START, asOf));
  const successful = sentToSnapshot.filter(r => epoch(r.sent_at) < epoch(to));
  const byStem = indexed(sentToSnapshot, row => row.stem_id);
  for (const r of successful) {
    const owner = trader(profileForReminder(r.recipient_user_id) || (r.recipient_user_id ? { id: r.recipient_user_id } : null));
    count(owner, 'remindersTotal');
    if (windowed(r.sent_at, from, to)) count(owner, 'remindersWeek');
  }
  for (const f of eligible) {
    const stem = f.stem, owner = trader(f.assignment?.profile || f.assignment?.pendingTrader || f.assignment?.reportedTrader);
    const deadline = nomBWeeklyDeadline(stem.CreatedDate);
    if (f.waived) continue;
    const delivered = nomBDate(stem.Delivery_Date__c);
    const actualDeliveryDate = delivered && delivered <= nomBToday(new Date(asOf)) ? delivered : null;
    const hasDocument = f.documents.length > 0;
    if (!hasDocument) {
      const overdue = epoch(asOf) > epoch(deadline);
      const overdueDelivered = Boolean(overdue && actualDeliveryDate);
      count(owner, 'missing');
      if (overdue) count(owner, 'overdue');
      if (overdueDelivered) count(owner, 'overdueDelivered');
      let reason = f.assignment?.status || 'UNRESOLVED_TRADER';
      if (f.assignment?.profile) reason = 'Nom B not filed';
      if (f.assignment?.reportedTrader) reason = 'FCOS login unverified';
      if (f.assignment?.pendingTrader) reason = 'Nom B not filed (Trader activation pending)';
      cases.push({
        stemId: stem.Id, reference: stem.RefCode__c || stem.Name,
        trader: { traderId:owner.traderId, name:owner.name }, buyer: f.nomination?.Account__r?.Name || stem.Account__r?.Name,
        vessel: stem.Vessel__r?.Name, port: stem.Port__r?.Name, createdAt: stem.CreatedDate,
        deadline, actualDeliveryDate,
        lastReminderAt: (byStem.get(stem.Id) || []).map(r => r.sent_at).sort().at(-1) || null,
        overdue, overdueDelivered, reason,
      });
    }
    if (windowed(f.filedAt, from, to)) count(owner, 'filed');
    const dueThisWeek = windowed(deadline, from, to);
    if (dueThisWeek && f.deadlineOwner?.id && (!hasDocument || f.filedAt)) {
      const deadlineTrader = trader(f.deadlineOwner);
      count(deadlineTrader, 'due');
      if (hasDocument && epoch(f.filedAt) <= epoch(deadline)) count(deadlineTrader, 'onTime');
    } else if (dueThisWeek) {
      if (!f.deadlineOwner?.id && hasDocument && !f.filedAt) scoringCoverage.missingBoth += 1;
      else if (!f.deadlineOwner?.id) scoringCoverage.missingOwner += 1;
      else scoringCoverage.missingTime += 1;
    } else if (hasDocument && !f.filedAt) scoringCoverage.outsidePeriod += 1;
  }
  if (Object.values(unassigned).some(value => typeof value === 'number' && value > 0)) traders.set('unassigned', unassigned);

  const history = new Map(prior.map(row => [row.week, row.snapshot?.totals]));
  const trend = [];
  const weeklySends = indexed(successful, r => {
    const reportDate = nomBToday(new Date(r.sent_at));
    return day(reportDate, (8 - new Date(reportDate + 'T00:00:00Z').getUTCDay()) % 7 || 7);
  });
  for (let reportingWeek = FIRST_MONDAY; reportingWeek <= week; reportingWeek = day(reportingWeek, 7)) {
    const measured = reportingWeek === week ? totals : history.get(reportingWeek);
    trend.push({ week: reportingWeek, missing: measured?.missing ?? null, overdue: measured?.overdue ?? null,
      overdueDelivered: measured?.overdueDelivered ?? null, remindersWeek: (weeklySends.get(reportingWeek) || []).length });
  }
  cases.sort((a,b) => Number(b.overdueDelivered) - Number(a.overdueDelivered) || Number(b.overdue) - Number(a.overdue) || a.deadline.localeCompare(b.deadline) || a.stemId.localeCompare(b.stemId));
  const unverified = Object.values(scoringCoverage).reduce((sum, n) => sum + n, 0);
  return { week, periodStart, periodEnd, asOf, totals, cases, unverified, scoringCoverage, trend,
    remindersScanThrough: scanThrough || null, remindersCoverageIncomplete: !(epoch(scanThrough) >= epoch(to)),
    traders: [...traders.values()].sort((a,b) => a.name.localeCompare(b.name)) };
}

async function unwrap(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

async function allRows(query) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const batch = await unwrap(query().range(offset, offset + 499));
    rows.push(...batch);
    if (batch.length < 500) return rows;
  }
}

async function profiles(client) {
  return allRows(() => client.from('user_profiles').select('id,email,full_name,active').order('id'));
}

function groupIds(ids, size = 100) {
  if (ids.some(id => !ID.test(id))) throw fail('NOM_B_WEEKLY_INVALID_SOURCE', 'Salesforce supplied an invalid record ID.');
  const result = [];
  for (let i = 0; i < ids.length; i += size) result.push(ids.slice(i, i + size));
  return result;
}

// A Salesforce identity match alone cannot grant team-wide report history.
function reviewedRecipientHashes(env) {
  const hashes = (env.FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES || '').split(',').map(value => value.trim());
  const approved = new Set(hashes);
  if (approved.size !== hashes.length || hashes.some(hash => !/^[a-f0-9]{64}$/u.test(hash))) return null;
  return approved;
}

function reviewedRecipients(members, env) {
  const approved = reviewedRecipientHashes(env);
  if (!approved) throw fail('NOM_B_WEEKLY_REVIEW_REQUIRED','Verify the approved weekly recipient list.');
  const roster = members.roster.filter(({user_id,email}) => approved.has(
    createHash('sha256').update(JSON.stringify([user_id,lowerEmail(email)])).digest('hex')
  ));
  if (!roster.length) throw fail('NOM_B_WEEKLY_REVIEW_REQUIRED','No current trader matches the approved weekly recipient list.');
  return { ...members, roster, held:members.roster.length - roster.length };
}

async function loadRoster(gateway, directory) {
  // A Buyer record type establishes role even for an active trader with
  // no cases in the November report cohort. Never use customer contacts.
  const names = await gateway.query("SELECT Buyer_Supplier_Trader__c FROM Nomination__c WHERE RecordType.DeveloperName = 'Buyer' AND Deprecated__c = false AND Buyer_Supplier_Trader__c != null GROUP BY Buyer_Supplier_Trader__c");
  const activeUsers = await gateway.query("SELECT Id, Name, Email, IsActive FROM User WHERE UserType = 'Standard'");
  const knownNames = indexed(activeUsers, user => normalizeTrader(user.Name));
  const roster = new Map();
  let unresolved = 0;
  for (const row of names) {
    const matches = knownNames.get(normalizeTrader(row.Buyer_Supplier_Trader__c)) || [];
    const match = resolveMissingNomBOwner(row, directory, matches);
    const owner = reportDisplayProfile(match.profile);
    if (owner && EMAIL.test(lowerEmail(owner.email))) roster.set(owner.id, { user_id: owner.id, name: owner.full_name || row.Buyer_Supplier_Trader__c, email: lowerEmail(owner.email) });
    else unresolved += 1;
  }
  return { roster: [...roster.values()], unresolved };
}

function matchFiling(fact, operations, versions) {
  const measured = operations.filter(op => op.nomination_id === fact.nomination?.Id && op.result?.verified === true &&
      fact.documents.some(doc => doc.ContentDocumentId === op.result?.contentDocumentId));
  const matches = measured.map(op => versions.get(op.result?.contentVersionId)).filter((v, i) =>
    v && v.ContentDocumentId === measured[i]?.result?.contentDocumentId && Number.isFinite(epoch(v.CreatedDate)));
  return matches.map(x => x.CreatedDate).sort()[0] || null;
}

function deadlineAssignment(fact, rows) {
  if (!fact.nomination || !fact.assignment?.profile) return null;
  const deadline = epoch(nomBWeeklyDeadline(fact.stem.CreatedDate));
  // No Nomination history object is exposed. A single unchanged Buyer
  // Confirmation that already existed at the deadline is usable evidence.
  // A later edit or a competing confirmation makes attribution unknown.
  const existed = rows.filter(r => epoch(r.CreatedDate) <= deadline);
  if (existed.length !== 1 || existed[0].Id !== fact.nomination.Id || !activeNomBConfirmation(existed[0]) ||
      !(epoch(existed[0].SystemModstamp) <= deadline)) return null;
  return fact.assignment.profile;
}

// Salesforce uploads outside FCOS have no operation receipt. Only credit a
// direct first publication to this buyer confirmation, never a later link.
export function directNomBFilingTime(fact, confirmation, versions, asOf) {
  if (!fact.deadlineOwner?.id || fact.waived !== false || fact.filedAt != null ||
      fact.documents.length !== 1 || versions.length !== 1 || isCancelledStem(fact.stem) ||
      !activeNomBConfirmation(confirmation) || confirmation.IsDeleted !== false ||
      confirmation.Id !== fact.nomination?.Id || confirmation.STEM__c !== fact.stem.Id) return null;
  const [link] = fact.documents;
  const [version] = versions;
  const doc = link.ContentDocument;
  if (![confirmation.Id, fact.stem.Id, doc?.Id, version?.Id].every(id => ID.test(id || '')) ||
      link.LinkedEntityId !== confirmation.Id || doc.Id !== link.ContentDocumentId || doc.IsDeleted !== false ||
      doc.LatestPublishedVersionId !== version.Id || version.ContentDocumentId !== doc.Id ||
      version.FirstPublishLocationId !== confirmation.Id || version.VersionNumber !== '1' ||
      version.IsLatest !== true || version.PublishStatus !== 'P') return null;
  const times = [fact.stem.CreatedDate, confirmation.CreatedDate, version.CreatedDate, asOf].map(value =>
    typeof value === 'string' && nomBDate(value.slice(0, 10)) &&
    /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? epoch(value) : NaN);
  if (!times.every((t, i) => Number.isFinite(t) && (!i || t >= times[i - 1]))) return null;
  return new Date(times[2]).toISOString();
}

async function addDirectFilings({ facts, byStem, byUploadStem, org, client, gateway, asOf }) {
  const candidates = facts.filter(f => f.documents.length === 1 && f.deadlineOwner?.id &&
    !f.filedAt && !f.waived && !isCancelledStem(f.stem) && !byUploadStem.has(f.stem.Id));
  if (!candidates.length) return;

  // A pending, failed or unverified FCOS operation is never a direct upload.
  const blocked = new Set();
  for (const group of groupIds(candidates.map(f => f.stem.Id))) {
    const rows = await allRows(() => client.from('missing_nom_b_upload_operations')
      .select('stem_id').eq('source_org_id', org).in('stem_id', group).order('operation_id'));
    for (const row of rows) {
      if (!group.includes(row.stem_id)) throw fail('NOM_B_WEEKLY_INVALID_SOURCE', 'Unexpected upload operation in weekly report.');
      blocked.add(row.stem_id);
    }
  }
  const direct = candidates.filter(f => !blocked.has(f.stem.Id));
  const versions = [];
  for (const group of groupIds([...new Set(direct.map(f => f.documents[0].ContentDocumentId))])) {
    versions.push(...await gateway.query('SELECT Id,ContentDocumentId,CreatedDate,FirstPublishLocationId,VersionNumber,IsLatest,PublishStatus FROM ContentVersion WHERE ContentDocumentId IN ('
      + group.map(id => "'" + id + "'").join(',') + ')'));
  }
  const byDocument = indexed(versions, v => v.ContentDocumentId);
  for (const f of direct) {
    const confirmations = byStem.get(f.stem.Id).filter(activeNomBConfirmation);
    if (confirmations.length !== 1) continue;
    f.filedAt = directNomBFilingTime(f, confirmations[0], byDocument.get(f.documents[0].ContentDocumentId) || [], asOf);
  }
}

async function pendingWeeklyTraders(client) {
  const { data, error } = await client.rpc('fcos_pending_trader_reporting_identities');
  // On pre-migration deployments the weekly job continues without pending
  // attribution. Any other database failure must surface instead of publishing.
  if (error?.code === 'PGRST202') return [];
  if (error) throw error;
  if (!Array.isArray(data)) throw fail('NOM_B_WEEKLY_PENDING_TRADERS_INVALID', 'Could not verify pending Trader assignments.');
  return data;
}

async function collectWeekly({ client, gateway, org, week, asOf, directory, members }) {
  const stems = await gateway.query(`SELECT Id, CreatedDate FROM STEM__c WHERE CreatedDate >= ${START} AND CreatedDate < ${asOf} ORDER BY Id`);
  const stemIds = stems.map(s => s.Id);
  const groups = groupIds(stemIds);
  const [facts, nominations, uploads, prior, reminders, scan, pendingTraders] = await Promise.all([
    gateway.facts(stemIds, client),
    (async () => {
      const rows = [];
      for (const group of groups) rows.push(...await gateway.query(`SELECT Id, STEM__c, IsDeleted, CreatedDate, SystemModstamp, Deprecated__c, RecordType.DeveloperName FROM Nomination__c WHERE RecordType.DeveloperName = 'Buyer' AND STEM__c IN (${group.map(id => "'" + id + "'").join(',')})`));
      return rows;
    })(),
    allRows(() => client.from('missing_nom_b_upload_operations').select('operation_id,stem_id,nomination_id,result').eq('source_org_id',org).eq('status','Completed').gte('updated_at',START).order('operation_id')),
    allRows(() => client.from(SNAPSHOTS).select('week,totals:snapshot->totals').lt('week',week).order('week')),
    allRows(() => client.from('missing_nom_b_reminders').select('id,stem_id,recipient_user_id,status,sent_at').eq('source_org_id',org).eq('status','Sent').gte('sent_at',START).lt('sent_at',asOf).order('id')),
    unwrap(client.from('missing_nom_b_scan_state').select('completed_through').eq('source_org_id',org).maybeSingle()),
    pendingWeeklyTraders(client),
  ]);
  if (facts.length !== stems.length || new Set(facts.map(f => f.stem.Id)).size !== stems.length) throw fail('NOM_B_WEEKLY_PARTIAL_STEMS', 'The source STEM list changed while compiling the snapshot.');
  const created = new Map(stems.map(row => [row.Id,row.CreatedDate]));
  const byStem = indexed(nominations, row => row.STEM__c);
  const byUploadStem = indexed(uploads, row => row.stem_id);
  const versionsWanted = new Set();
  const waivers = new Set();
  for (const group of groups) {
    const rows = await unwrap(client.from('dashboard_nom_b_policies').select('stem_id,mode').in('stem_id', group).eq('mode','waive'));
    for (const row of rows) waivers.add(row.stem_id);
  }
  for (const f of facts) {
    f.stem.CreatedDate = created.get(f.stem.Id);
    for (const op of byUploadStem.get(f.stem.Id) || []) {
      const id = op.result?.contentVersionId;
      if (ID.test(id || '') && f.documents.some(doc => doc.ContentDocumentId === op.result?.contentDocumentId)) versionsWanted.add(id);
    }
  }
  const data = await gateway.byIds('ContentVersion','Id,ContentDocumentId,CreatedDate',[...versionsWanted]);
  const versions = new Map(data.map(row => [row.Id,row]));
  for (const f of facts) {
    f.filedAt = matchFiling(f,byUploadStem.get(f.stem.Id) || [],versions);
    f.assignment = weeklyNomBReportAssignment(f,directory,pendingTraders);
    f.deadlineOwner = deadlineAssignment(f,byStem.get(f.stem.Id) || []);
    f.waived = waivers.has(f.stem.Id) && !f.documents.length;
  }
  await addDirectFilings({ facts, byStem, byUploadStem, org, client, gateway, asOf });
  const directoryById = new Map(directory.map(x => [x.id,x]));
  return { ...buildNomBWeeklySnapshot({ week, asOf, facts, reminders, roster: members.roster, prior: prior.map(row => ({ week:row.week, snapshot:{ totals:row.totals } })), scanThrough:scan?.completed_through,
    profileForReminder: userId => reportDisplayProfile(directoryById.get(userId)) }), unresolvedRecipients: members.unresolved };
}

export function renderNomBWeeklyMail(snapshot, recipient) {
  const { totals, traders, week } = snapshot;
  const link = new URL('/missing-nom-b/weekly', ORIGIN);
  link.searchParams.set('week', week);
  const subject = `Nom B weekly | ${totals.missing} missing · ${totals.overdue} overdue | ${week}`;
  const rate = row => row.due ? `${row.onTime}/${row.due} (${Math.round(row.onTime * 100 / row.due)}%)` : '—';
  const cells = row => [row.name,row.missing,row.overdue,row.overdueDelivered,row.filed,rate(row),row.remindersWeek,row.remindersTotal];
  const headers = ['Buyer trader','Missing now','Overdue','Overdue (Delivered)','Verified filings this week','On time (scored only)','Reminders this week','Reminders since 1 Nov'];
  const scoring = weeklyScoringSummary(snapshot);
  const scoringNote = scoring ? [scoring.headline, scoring.detail].filter(Boolean).join(' ') : '';
  const coverage = weeklyReminderSummary(snapshot).text;
  const rosterNote = snapshot.unresolvedRecipients > 0 ? `${snapshot.unresolvedRecipients} buyer-trader assignments could not be matched to a verified active FCOS address.` : '';
  const trendSeries = [['missing','Missing','#236aa2'],['overdue','Overdue','#eab308'],
    ['overdueDelivered','Overdue (Delivered)','#a61124'],['remindersWeek','Reminders sent','#754bab']];
  const trend = snapshot.trend.slice(-8);
  const max = Math.max(1,...trend.flatMap(point => trendSeries.map(([key]) => point[key] ?? 0)));
  const trendHtml = '<h3>Overall weekly trend</h3><table cellpadding="2" cellspacing="0"><thead><tr><th>Week</th>'+
    trendSeries.map(([,label,color]) => '<th style="color:'+(label === 'Overdue' ? '#805700' : color)+'">'+label+'</th>').join('')+'</tr></thead><tbody>'+
    trend.map(point => '<tr><th scope="row">'+escape(point.week)+'</th>'+trendSeries.map(([key,,color]) => {
      const value = point[key];
      if (value == null) return '<td>—</td>';
      const pixels = value > 0 ? Math.max(2,Math.round(value / max * 55)) : 0;
      const bar = pixels ? '<span style="display:inline-block;vertical-align:middle;height:7px;width:'+pixels+'px;background-color:'+color+'"></span> ' : '';
      return '<td style="min-width:76px;white-space:nowrap;'+(key==='overdueDelivered'?'color:#a61124;font-weight:bold':'')+'">'+bar+value+'</td>';
    }).join('')+'</tr>').join('')+'</tbody></table>';
  const bodyRows = [...traders, totals].map(row => '<tr>'+cells(row).map((v,i) => '<td style="padding:8px;border-bottom:1px solid #d6dee8;'+(i === 3?'color:#a61124;background-color:#fff0f1;font-weight:bold;':'')+'">'+escape(v)+'</td>').join('')+'</tr>').join('');
  const text = [
    subject, `Reporting period: ${snapshot.periodStart} to ${snapshot.periodEnd} (Hong Kong). Snapshot: ${snapshot.asOf}.`,
    scoringNote, headers.join(' | '), ...[...traders,totals].map(row => cells(row).join(' | ')),
    scoring ? null : `Unverified filing or ownership evidence: ${snapshot.unverified}.`, coverage, rosterNote, `Open the weekly Nom B snapshot in FCOS: ${link.href}`,
  ].filter(Boolean).join('\n\n');
  const html = '<div style="font:14px Arial,sans-serif;color:#172b4d"><h2>Weekly Nom B filing report</h2><p>'+escape(text.split('\n\n')[1])+
    '</p><p><strong style="color:#a61124">'+totals.overdueDelivered+' Overdue (Delivered)</strong>. Prioritize these cases for follow-up.</p>'+
    (scoringNote ? '<p>'+escape(scoringNote)+'</p>' : '')+'<table cellpadding="0" cellspacing="0"><thead><tr>'+
    headers.map((h,i) => '<th style="text-align:left;padding:8px;background-color:'+(i===3?'#fff0f1;color:#a61124':'#eff3f8')+'">'+escape(h)+'</th>').join('')+
    '</tr></thead><tbody>'+bodyRows+'</tbody></table>'+
    (scoring ? '' : '<p>Cases with unverified filing or ownership evidence: '+snapshot.unverified+'.</p>')+
    (coverage ? '<p>'+escape(coverage)+'</p>' : '')+(rosterNote ? '<p>'+escape(rosterNote)+'</p>' : '')+trendHtml+'<p><a href="'+escape(link.href)+'">Open the weekly Nom B snapshot in FCOS</a> to see the complete list and trend.</p></div>';
  return { to:recipient, subject, text, html };
}

async function snapshotRow(client, week) {
  let query = client.from(SNAPSHOTS).select('week,snapshot');
  query = week ? query.eq('week',week) : query.order('week',{ ascending:false }).limit(1);
  return unwrap(query.maybeSingle());
}

export async function getNomBWeeklySnapshot({ week }, context) {
  if (week && !monday(week)) throw fail('NOM_B_WEEKLY_INVALID_DATE', 'Choose a valid reporting Monday.', 400);
  const { client, profile } = context;
  const account = await unwrap(client.from('user_profiles').select('id,active,email').eq('id',profile.id).maybeSingle());
  if (!account?.active || !EMAIL.test(lowerEmail(account.email))) throw fail('NOM_B_WEEKLY_DENIED', 'This report is available to active buyer traders.', 403);
  const latest = await unwrap(client.from(SNAPSHOTS).select('week').order('week',{ ascending:false }).limit(1).maybeSingle());
  if (!latest) throw fail('NOM_B_WEEKLY_NOT_FOUND', 'No weekly report has been published.', 404);
  const allowed = await unwrap(client.from(DELIVERIES).select('user_id').eq('week',latest.week).eq('user_id',account.id)
    .eq('recipient_email',lowerEmail(account.email)).neq('status','Skipped').maybeSingle());
  if (!allowed) throw fail('NOM_B_WEEKLY_DENIED', 'This report is available to authorized buyer traders.', 403);
  // A new report and its recipients may publish between these reads.
  // The checked roster covers its own Monday and earlier reports only.
  const requestedWeek = week || latest.week;
  const row = requestedWeek > latest.week ? null : await snapshotRow(client,requestedWeek);
  if (!row || row.week !== requestedWeek || row.snapshot?.week !== requestedWeek) {
    throw fail('NOM_B_WEEKLY_NOT_FOUND', 'No report was published for this week.', 404);
  }
  return { snapshot:row.snapshot };
}

function readNomBWeeklyRuntimeProof(body, request, env = process.env) {
  if (request?.method !== 'POST') throw fail('NOM_B_WEEKLY_PROOF_METHOD','Use POST for the weekly runtime check.',405);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 || !Object.hasOwn(body,'deploymentId') || !Object.hasOwn(body,'rosterDigest')
    || typeof body.deploymentId !== 'string' || !/^dpl_[A-Za-z0-9]+$/u.test(body.deploymentId)
    || typeof body.rosterDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(body.rosterDigest)) {
    throw fail('NOM_B_WEEKLY_PROOF_INPUT','The deployment ID and reviewed roster digest are required.',400);
  }
  const safety = currentDeploymentRequestSafety();
  const deploymentId = marketCronDeploymentId(env);
  if (!safety?.hostname || deploymentId !== body.deploymentId) {
    throw fail('NOM_B_WEEKLY_PROOF_DEPLOYMENT','The requested deployment could not be verified.',409);
  }
  const hashes = reviewedRecipientHashes(env);
  const rosterMatches = hashes !== null
    && createHash('sha256').update(JSON.stringify([...hashes].sort())).digest('hex') === body.rosterDigest;
  const weeklyConfigured = env.VERCEL_ENV === 'production' && env.FCOS_ENABLE_MISSING_NOM_B_WEEKLY === 'true';
  return {
    deploymentId,
    weeklyConfigured,
    rosterMatches,
    readOnly: safety.readOnly,
    outboundAllowed: weeklyConfigured && isExternalActionEnabled('email_delivery',env),
  };
}

export function createNomBWeeklyHandlers({ requireCronAuthorization, supabaseAdminClient, isAdministratorUserType }) {
  return {
    missingNomBWeeklyRuntimeProof(body, request, context) {
      if (!isAdministratorUserType?.(context?.profile?.user_type)) {
        throw fail('NOM_B_WEEKLY_PROOF_DENIED','Administrator or General Manager access required.',403);
      }
      return readNomBWeeklyRuntimeProof(body, request);
    },
    missingNomBWeeklySnapshot: (body, _request, context) => getNomBWeeklySnapshot(body, context),
    async missingNomBWeeklyCron(_body, request) {
      requireCronAuthorization(request);
      const relayedDeployment = request.headers?.[deploymentHeader];
      if (relayedDeployment && relayedDeployment !== marketCronDeploymentId()) {
        throw fail('NOM_B_WEEKLY_DEPLOYMENT_CHANGED', 'The live deployment changed before the weekly Nom B report could run.', 409);
      }
      return runNomBWeeklyReport(supabaseAdminClient());
    },
  };
}

// Exhausted claims do not prove delivery. Keep the original outcomes immutable.
async function weeklyResult(client, result) {
  if (result.failed || result.uncertain) return { ...result, status:'attention_required' };
  // A claim can expire another worker’s send while returning new work.
  // Preserve batch counters, but report unresolved outcomes for the whole week.
  const unresolved = await unwrap(client.from(DELIVERIES).select('status').eq('week',result.week)
    .in('status',['Failed','Uncertain']).limit(1).maybeSingle());
  return unresolved ? { ...result, status:'attention_required' } : result;
}

// The runner publishes a nonempty roster and snapshot in one transaction.
// A stalled final batch cannot rely on another claim to expire it. Report it
// without claiming work, fetching addresses or retrying an ambiguous send.
async function verifyWeeklyCutoff(client, week) {
  const status = () => client.from(DELIVERIES).select('status');
  const [current, incomplete, earlier] = await Promise.all([
    unwrap(status().eq('week',week).limit(1).maybeSingle()),
    unwrap(status().eq('week',week).neq('status','Sent').limit(1).maybeSingle()),
    unwrap(status().lt('week',week).in('status',['Pending','Sending','Failed','Uncertain']).limit(1).maybeSingle()),
  ]);
  if (!current) throw fail('NOM_B_WEEKLY_PUBLICATION_MISSING','No weekly delivery roster was published.');
  if (incomplete) throw fail('NOM_B_WEEKLY_DELIVERY_INCOMPLETE','Review weekly delivery outcomes before taking any action.');
  if (earlier) throw fail('NOM_B_WEEKLY_PRIOR_UNRESOLVED','An earlier weekly delivery needs review.');
  return { status:'delivery_verified', week };
}

export async function runNomBWeeklyReport(client, deps = {}) {
  const { env = process.env, now = () => new Date(), gateway = createMissingNomBGateway(),
    sender = resolveGraphEmailSender, sendMail = sendOperationalMail, rosterFor = loadRoster,
    collect = collectWeekly, loadProfiles = profiles } = deps;
  if (env.VERCEL_ENV !== 'production' || env.FCOS_ENABLE_MISSING_NOM_B_WEEKLY !== 'true' || !isExternalActionEnabled('email_delivery',env)) return { status:'disabled' };
  const observed = now(), week = nomBToday(observed);
  // Two read-only checks at 13:20 and 13:25 HKT, after the 15-minute claim timeout.
  if (monday(week) && observed >= new Date(instant(week,'13:20:00')) && observed < new Date(instant(week,'13:30:00'))) {
    return verifyWeeklyCutoff(client, week);
  }
  const opens = Date.parse(instant(week,'11:00:00'));
  const closes = Date.parse(instant(week,'13:00:00'));
  const inWindow = ms => ms >= opens && ms < closes;
  if (!monday(week) || !inWindow(observed.getTime())) return { status:'outside_window' };
  // Collection, publication and earlier recipients can each outlast the window.
  function requireWindow() {
    const ms = now().getTime();
    if (!inWindow(ms)) throw fail('NOM_B_WEEKLY_WINDOW_CLOSED','The weekly delivery window closed before the next operation.');
    return ms;
  }
  let row = await snapshotRow(client,week);
  if (row) {
    const work = await unwrap(client.from(DELIVERIES).select('status').eq('week',week).in('status',['Pending','Sending']).limit(1).maybeSingle());
    if (!work) return weeklyResult(client, { status:'complete', week, sent:0 });
  }
  const senderInfo = await sender(client,PURPOSE,{ env });
  const org = await gateway.verify();
  const directory = await loadProfiles(client);
  const eligible = await rosterFor(gateway,directory);
  if (!eligible.roster.length) throw fail('NOM_B_WEEKLY_ROSTER_EMPTY','No verified buyer-trader recipients were found.');
  const members = reviewedRecipients(eligible,env);
  if (!row) {
    const snapshot = await collect({ client,gateway,org,week,asOf:observed.toISOString(),directory,members:eligible });
    requireWindow();
    await unwrap(client.rpc('missing_nom_b_weekly_publish',{ p_week:week,p_snapshot:snapshot,
      p_recipients:members.roster.map(({ user_id,email }) => ({ user_id,email })) }));
    row = await snapshotRow(client,week);
  }
  if (row?.snapshot?.week !== week) throw fail('NOM_B_WEEKLY_SNAPSHOT_MISSING','The immutable weekly snapshot could not be verified.');
  const token = randomUUID();
  // Use the start of the RPC as a conservative bound on the database's 15-minute lease.
  const claimStarted = requireWindow();
  const claims = await unwrap(client.rpc('missing_nom_b_weekly_claim',{p_week:week,p_token:token,p_limit:8}));
  // The claim RPC can expire a stale Sending row without issuing a new claim.
  if (!claims.length) return weeklyResult(client, { status:'no_claims', week, sent:0 });
  const roster = new Map(members.roster.map(user => [user.user_id,user.email]));
  const result = { status:'ok', week, sent:0, skipped:0, failed:0, uncertain:0, unresolvedRecipients:members.unresolved };
  if (members.held) result.heldRecipients = members.held;
  for (const claim of claims) {
    let outcome = 'Sent', code = null, attempted = false;
    try {
      const profile = await unwrap(client.from('user_profiles').select('active,email').eq('id',claim.user_id).maybeSingle());
      if (!profile?.active || lowerEmail(profile.email) !== claim.recipient_email || roster.get(claim.user_id) !== claim.recipient_email) {
        outcome = 'Skipped';
        code = 'RECIPIENT_REVOKED';
      } else {
        const mail = renderNomBWeeklyMail(row.snapshot,claim.recipient_email);
        const elapsed = requireWindow() - claimStarted;
        if (elapsed < 0 || elapsed >= 15 * 60 * 1000) {
          throw fail('NOM_B_WEEKLY_CLAIM_EXPIRED','The weekly delivery claim can no longer be verified.');
        }
        attempted = true;
        await sendMail(mail,{ client,env,purposeKey:PURPOSE,mailboxSnapshot:{ id:senderInfo.mailboxId,emailAddress:senderInfo.emailAddress } });
      }
    } catch (error) {
      outcome = attempted && error?.mailDeliveryUncertain !== false ? 'Uncertain' : 'Failed';
      code = /^[A-Z0-9_]{1,80}$/.test(error?.code || '') ? error.code : 'NOM_B_WEEKLY_SEND_ERROR';
    }
    const finished = await unwrap(client.rpc('missing_nom_b_weekly_finish',{p_week:week,p_user_id:claim.user_id,p_token:token,p_status:outcome,p_code:code}));
    if (!finished) throw fail('NOM_B_WEEKLY_OUTCOME_UNVERIFIED','The send outcome was not written to the original claim.');
    result[outcome.toLowerCase()] += 1;
  }
  return weeklyResult(client, result);
}
