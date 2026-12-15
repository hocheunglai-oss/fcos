import { randomUUID } from 'node:crypto';
import { check, get, hash, snapshot, text } from './_termsWorkflow.js';
import { emailRouterGraphFetch } from './_emailRouterCore.js';
import { requireExternalActionGate } from './_externalActionGates.js';

export function mailboxes(user, env = process.env) {
  const assignments = JSON.parse(env.FCOS_TERMS_MAILBOXES || '{}');
  const permitted = assignments[user.id];
  if (!permitted || !user.email || permitted.own?.toLowerCase() !== user.email.toLowerCase()) return [];
  return [...new Set([user.email, ...(permitted.shared || [])].map((m) => m.toLowerCase()))];
}
export function mailboxPath(user, mailbox, env = process.env) {
  check(mailboxes(user, env).includes(mailbox), 'Mailbox access denied', 403);
  return '/users/' + encodeURIComponent(mailbox);
}
function mid(value) {
  check(/^[A-Za-z0-9_+=/-]{4,1024}$/.test(value), 'Invalid message ID');
  return encodeURIComponent(value);
}
async function graph(path, options = {}) {
  const result = await emailRouterGraphFetch(path, { signal: AbortSignal.timeout(20000), ...options });
  return result.json();
}
export async function searchMail(user, b) {
  const prefix = mailboxPath(user, b.mailbox);
  const params = new URLSearchParams({
    $top: '20',
    $select: 'id,subject,from,receivedDateTime',
    $filter: "contains(subject,'" + text(b.query, 120).replaceAll("'", "''") + "')",
  });
  const { value } = await graph(prefix + '/messages?' + params);
  return { messages: value.map((m) => ({ ...m, from: m.from?.emailAddress?.address || '' })) };
}
function signature(body, files) {
  return hash([body.replace(/\s+/g, ' ').trim(), files.map((f) => [f.name, f.sha256]).sort()]);
}
export async function capture(a, user, b, save, draft) {
  const mailbox = draft?.mailbox || b.mailbox;
  const prefix = mailboxPath(user, mailbox);
  const path = prefix + '/messages/' + mid(b.messageId);
  const msg = await graph(path, { headers: { prefer: 'outlook.body-content-type="text"' } });
  if (draft) {
    const folder = await graph(prefix + '/mailFolders/sentitems?$select=id');
    check(!msg.isDraft && msg.parentFolderId === folder.id && msg.sentDateTime, 'Sent copy unconfirmed', 409);
    check(!a.drafts.some((d) => d !== draft && d.sentId === msg.id), 'Already reconciled', 409);
  }
  const files = [];
  if (msg.hasAttachments) {
    const parts = await graph(path + '/attachments');
    check(!parts['@odata.nextLink'], 'Attachment review required');
    for (const part of parts.value) {
      check(part.contentBytes, 'Unsupported attachment. Import manually.');
      files.push(await save(part.name, Buffer.from(part.contentBytes, 'base64'), 'attachment'));
    }
  }
  const body = msg.body?.content || '';
  const selected = await save(
    'Outlook correspondence.txt',
    Buffer.from([msg.subject, msg.sentDateTime, body].join('\n')),
    'evidence',
  );
  const copy = {
    evidenceId: selected.id,
    id: randomUUID(),
    messageId: msg.id,
    mailbox,
    subject: msg.subject,
    from: msg.from?.emailAddress?.address,
    recipients: [...(msg.toRecipients || []), ...(msg.ccRecipients || []), ...(msg.bccRecipients || [])].map(
      (r) => r.emailAddress?.address,
    ),
    sentAt: msg.sentDateTime,
    receivedAt: msg.receivedDateTime,
    body,
    files: files.map((f) => f.id),
    clauseIds: b.clauseIds || [],
    versionId: b.versionId,
  };
  if (draft) {
    draft.status = 'matched';
    draft.sentId = msg.id;
    draft.changed = signature(body, files) !== draft.signature || msg.subject !== draft.subject;
  }
  const existing = a.messages.find((m) => m.messageId === msg.id && m.mailbox === mailbox);
  if (existing) existing.clauseIds = [...new Set([...existing.clauseIds, ...copy.clauseIds])];
  else a.messages.push(copy);
  return { messageId: msg.id, subject: msg.subject, changed: draft?.changed };
}
export async function createDraft(a, d, user, load, send = graph) {
  check(d.status === 'queued' && d.ownerId === a.ownerId && user.id === a.ownerId, 'Owner changed', 409);
  const mailbox = user.email.toLowerCase();
  const path = mailboxPath(user, mailbox);
  const outputs = d.ids.map((id) => get(a.outputs, id));
  const files = outputs.map((o) => {
    check(
      o.approved && o.snapshot === snapshot(a, get(a.versions, o.versionId), o.entity) && o.snapshot === d.snapshot,
    );
    return get(a.files, o.fileId);
  });
  const [body, ...bytes] = await Promise.all(files.map(load));
  const subject = 'Agreement review — ' + a.customer.replace(/[\r\n]/g, ' ');
  const payload = {
    subject,
    body: { contentType: 'Text', content: body.toString('utf8') },
    internetMessageHeaders: [{ name: 'x-fcos-terms-id', value: d.id }],
    attachments: bytes.map((file, i) => ({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: files[i + 1].name,
      contentBytes: file.toString('base64'),
    })),
  };
  check(Buffer.byteLength(JSON.stringify(payload)) < 3900000, 'Draft exceeds attachment limit');
  requireExternalActionGate('email_delivery');
  const created = await send(path + '/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  check(created.isDraft && created.id, 'Draft creation unconfirmed', 409);
  Object.assign(d, {
    status: 'tracking',
    mailbox,
    subject,
    messageId: created.id,
    signature: signature(payload.body.content, files.slice(1)),
  });
}

export async function selectedMessageText(user, b, read = graph) {
  const path = mailboxPath(user, b.mailbox) + '/messages/' + mid(b.messageId) + '?$select=subject,body';
  const msg = await read(path, { headers: { prefer: 'outlook.body-content-type="text"' } });
  return [msg.subject, msg.body?.content].filter(Boolean).join('\n');
}
