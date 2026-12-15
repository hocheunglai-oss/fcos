import { createHash, randomUUID } from 'node:crypto';

export function check(condition, message = 'Invalid terms request', status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status, expose: true });
}
export const hash = (value) =>
  createHash('sha256')
    .update(Buffer.isBuffer(value) ? value : JSON.stringify(value))
    .digest('hex');
export function text(value, max = 12000) {
  check(typeof value === 'string' && value.trim() && value.length <= max, 'Missing or invalid text');
  return value.trim();
}
export const optional = (value) => (value ? text(value) : '');
export const get = (items, id) => {
  const item = items?.find((v) => v.id === id);
  check(item, 'Record not found', 404);
  return item;
};
export const externalKinds = ['email', 'proposal', 'redline'];
const managerActions = new Set([
  'review',
  'decision',
  'accept',
  'renewal',
  'assign',
  'reference',
  'referenceDecision',
  'approveOutput',
  'entities',
  'link',
  'verifyEvidence',
]);
export function termsManagerId(id, env = process.env) {
  const bound = env.FCOS_TERMS_MANAGER_SHA256;
  if (!bound) return env.FCOS_TERMS_MANAGER_ID;
  // A deployment-bound pilot may never fall back to another identity.
  if (env.FCOS_TERMS_MODE !== 'pilot' || env.FCOS_TERMS_MANAGER_ID || !id ||
      createHash('sha256').update(String(id)).digest('hex') !== bound) return null;
  return id;
}

export function authorize(action, user, env = process.env) {
  const manager = Boolean(user?.id && user.id === termsManagerId(user.id, env));
  check(
    user?.active && ((!env.FCOS_TERMS_MANAGER_SHA256 && env.FCOS_TERMS_MODE === 'enabled') || (manager && env.FCOS_TERMS_MODE === 'pilot')),
    'T&C access disabled',
    403,
  );
  check(manager || !managerActions.has(action), 'Vincent approval required', 403);
  return manager;
}
function day(date) {
  check(
    /^\d{4}-\d\d-\d\d$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date,
    'Invalid calendar date',
  );
  return date;
}
export function deadline(date, days) {
  check(Number.isInteger(days) && days >= 0 && days <= 3650, 'Verify notice period');
  return new Date(Date.parse(day(date)) - days * 86400000).toISOString().slice(0, 10);
}
export function activeVersion(a, entity, today) {
  const last = a.approvals
    .filter((p) => p.entity === entity && p.effectiveDate <= today)
    .sort((x, y) => y.effectiveDate.localeCompare(x.effectiveDate))[0];
  return last && (!last.expiryDate || last.expiryDate >= today) ? last : null;
}
export function recordsFor(a, v, entity) {
  return v.clauses.map((c) => {
    const matches = a.decisions.filter((d) => d.versionId === v.id && d.clauseId === c.id);
    const decision = matches.findLast((d) => entity && d.entity === entity) || matches.findLast((d) => !d.entity);
    return {
      number: c.number,
      text: c.text,
      references: c.assessment?.references,
      assessment: c.assessment,
      ...decision,
    };
  });
}
export function externalFields(records) {
  return records
    .filter((d) => d.wording && d.decision !== 'accept')
    .map(({ number, wording, explanation }) => ({ number, wording, explanation }));
}
export function snapshot(a, v, entity) {
  return hash([v.id, v.sha256, entity, recordsFor(a, v, entity).map((row) => row.id || null)]);
}
export function notify(a, users, message, jobs, email = false) {
  for (const userId of new Set(users.filter(Boolean))) {
    const item = { id: randomUUID(), userId, message, createdAt: new Date().toISOString(), agreementId: a.id };
    a.notifications.push(item);
    if (email) jobs.push({ type: 'alert', notificationId: item.id, userId });
  }
}
export function createAgreement(b, userId) {
  return {
    id: randomUUID(),
    revision: 0,
    title: text(b.title, 250),
    customer: text(b.customer, 250),
    ownerId: userId,
    entities: entities(b.entities || []),
    versions: [],
    events: [],
    decisions: [],
    approvals: [],
    outputs: [],
    renewals: [],
    files: [],
    notifications: [],
    drafts: [],
    messages: [],
    checks: [],
  };
}
function entities(list) {
  check(Array.isArray(list) && list.length <= 50);
  return [...new Set(list.map((s) => text(s, 160)))];
}
export function transition(a, b, ctx, jobs) {
  const { userId, managerId, users } = ctx;
  const versionId = b.versionId,
    entity = optional(b.entity);
  const v = versionId ? get(a.versions, versionId) : null;
  const now = new Date().toISOString();
  const item = { id: randomUUID(), userId, createdAt: now, versionId, entity, clauseId: b.clauseId };
  if (entity) check(a.entities.includes(entity), 'Unknown entity');
  if (b.clauseId) get(v?.clauses, b.clauseId);
  switch (b.action) {
    case 'entities': {
      const next = entities(b.entities);
      check(
        [...a.approvals, ...a.decisions].every((d) => !d.entity || next.includes(d.entity)),
        'Retain entities with recorded decisions',
      );
      a.entities = next;
      break;
    }
    case 'assign':
      a.ownerId = get(users, b.ownerId).id;
      break;
    case 'comment': {
      if (b.replyTo) get(a.events, b.replyTo);
      const mentions = (b.mentions || []).map((id) => get(users, id).id);
      notify(a, mentions, 'You were mentioned in a T&C review', jobs, true);
      return { text: text(b.text), replyTo: b.replyTo, mentions };
    }
    case 'review':
      check(v?.clauses.length, 'Source text required');
      v.reviewedBy = userId;
      v.reviewedAt = now;
      break;
    case 'decision':
      check(
        v && b.clauseId && ['accept', 'reject', 'negotiate'].includes(b.decision.toLowerCase()),
        'Select a clause and decision',
      );
      check(
        !a.approvals.some((p) => p.versionId === versionId && (!entity || p.entity === entity)),
        'Create an amendment for approved terms',
        409,
      );
      a.decisions.push({
        ...item,
        risk: text(b.risk, 50),
        decision: b.decision.toLowerCase(),
        rationale: text(b.rationale),
        wording: optional(b.wording),
        fallback: optional(b.fallback),
        explanation: optional(b.explanation),
      });
      notify(a, [a.ownerId], 'FC decision recorded', jobs);
      return { decision: b.decision, risk: b.risk };
    case 'analyze':
      check(v);
      jobs.push({ type: 'analyze', versionId });
      break;
    case 'generate': {
      check(v && [...externalKinds, 'report', 'matrix', 'summary'].includes(b.kind));
      if (externalKinds.includes(b.kind))
        check(
          v.reviewedBy && externalFields(recordsFor(a, v, entity)).length,
          'Vincent must verify the source and record proposed wording',
        );
      jobs.push({ type: 'generate', kind: b.kind, versionId, entity, snapshot: snapshot(a, v, entity) });
      break;
    }
    case 'approveOutput': {
      const out = get(a.outputs, b.outputId);
      check(
        externalKinds.includes(out.kind) && out.snapshot === snapshot(a, get(a.versions, out.versionId), out.entity),
        'Regenerate stale output',
        409,
      );
      out.approved = true;
      out.approvedBy = userId;
      out.approvedAt = now;
      break;
    }
    case 'draft': {
      const out = get(a.outputs, b.outputId);
      const ids = [out.id, ...new Set(b.attachmentIds || [])];
      check(out.kind === 'email' && (userId === managerId || userId === a.ownerId), 'Owner or Vincent required', 403);
      const fingerprint = snapshot(a, get(a.versions, out.versionId), out.entity);
      ids.forEach((id, index) => {
        const x = get(a.outputs, id);
        check(
          x.approved && x.snapshot === fingerprint && (index === 0 || ['proposal', 'redline'].includes(x.kind)),
          'Review and approve the current package first',
        );
      });
      check(!a.drafts.some((d) => d.outputId === out.id), 'This draft already has a tracking record', 409);
      a.drafts.push({ ...item, outputId: out.id, ids, ownerId: a.ownerId, status: 'queued', snapshot: fingerprint });
      jobs.push({ type: 'draft', draftId: item.id });
      break;
    }
    case 'track': {
      const d = get(a.drafts, b.draftId);
      check(d.messageId && d.status !== 'matched');
      jobs.push({ type: 'track', draftId: d.id });
      break;
    }
    case 'verifyEvidence': {
      check(entity && v?.reviewedBy, 'Confirm the entity and source first');
      get(a.files, b.evidenceId);
      jobs.push({
        type: 'verifyEvidence',
        entity,
        versionId,
        evidenceId: b.evidenceId,
        snapshot: snapshot(a, v, entity),
      });
      break;
    }
    case 'accept': {
      check(entity && v?.reviewedBy, 'Confirm entity and source');
      check(
        !a.approvals.some((p) => p.entity === entity && p.effectiveDate >= b.effectiveDate),
        'An amendment must start after the previous approval',
      );
      const key = snapshot(a, v, entity);
      const evidence = a.checks.findLast((x) => x.snapshot === key && x.evidenceId === b.evidenceId);
      check(evidence && ['matched', 'different'].includes(evidence.result), 'Verify unambiguous acceptance first');
      if (evidence.result === 'different') text(b.justification);
      check(
        !a.approvals.some(
          (x) => x.entity === entity && (x.versionId === versionId || x.effectiveDate === b.effectiveDate),
        ),
        'Conflicting approval',
        409,
      );
      const effectiveDate = day(b.effectiveDate),
        expiryDate = b.expiryDate ? day(b.expiryDate) : null;
      check(!expiryDate || expiryDate >= effectiveDate, 'Expiry precedes start');
      if (expiryDate) check(b.noticeDays !== '' && b.noticeDays != null, 'Confirm notice days, including zero');
      const noticeDate = expiryDate ? deadline(expiryDate, Number(b.noticeDays)) : null;
      a.approvals.push({
        ...item,
        effectiveDate,
        expiryDate,
        noticeDate,
        evidenceId: b.evidenceId,
        checkId: evidence.id,
        justification: optional(b.justification),
        snapshot: key,
        terms: recordsFor(a, v, entity),
        renewalRule: optional(b.renewalRule),
      });
      if (noticeDate)
        for (const days of [90, 60, 30, 7, 0]) {
          const due = deadline(noticeDate, days);
          if (due >= now.slice(0, 10) || days === 0)
            jobs.push({ type: 'deadline', approvalId: item.id, dueAt: due + 'T01:00:00Z' });
        }
      break;
    }
    case 'renewal':
    case 'recommend': {
      check(
        entity && a.approvals.some((x) => x.entity === entity && x.versionId === versionId),
        'Select approved terms',
      );
      check(['renew', 'renegotiate', 'terminate'].includes(b.decision));
      check(b.action === 'renewal' || a.ownerId === userId, 'Owner required', 403);
      if (b.evidenceId) get(a.files, b.evidenceId);
      a.renewals.push({
        ...item,
        decision: b.decision,
        text: text(b.text),
        approved: b.action === 'renewal',
        evidenceId: b.evidenceId,
      });
      notify(
        a,
        [b.action === 'renewal' ? a.ownerId : managerId],
        'Renewal review updated',
        jobs,
        b.action === 'recommend',
      );
      break;
    }
    default:
      check(false, 'Unknown action');
  }
  return {};
}
