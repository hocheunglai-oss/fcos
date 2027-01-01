
const MAX = 512 * 1024;
const readResult = fn => new Promise((resolve, reject) => fn(r => r.status === 'succeeded' ? resolve(r.value) : reject(new Error('Outlook could not read the current email.'))));
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
const encoder = new TextEncoder();
function current(office) {
  if (!office?.context?.requirements?.isSetSupported('Mailbox', '1.8')) throw new Error('Outlook Mailbox 1.8 is required.');
  const item = office.context.mailbox.item;
  if (!item || item.itemType !== 'message' || !item.itemId) throw new Error('Open an email in Outlook read mode.');
  return item;
}
export function availablePdfs(attachments) {
  return attachments.filter(a => a.kind === 'file' && !a.inline && a.mime === 'application/pdf' && /\.pdf$/i.test(a.name) && a.name.length <= 180 && !/[\\/\x00-\x1f\x7f]/.test(a.name) && Number.isSafeInteger(a.size) && a.size > 0 && a.size <= MAX && a.id);
}
export async function readCurrent(office) {
  const item = current(office), id = item.itemId;
  const [text, raw] = await Promise.all([readResult(cb => item.body.getAsync('text', cb)), readResult(cb => item.getAllInternetHeadersAsync(cb))]);
  if (current(office).itemId !== id) throw new Error('The email changed. Read it again.');
  const headers = new Map();
  for (const line of raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const p = line.indexOf(':'); if (p > 0) { const key = line.slice(0, p).toLowerCase(); headers.set(key, [headers.get(key), line.slice(p + 1).trim()].filter(Boolean).join('; ')); } }
  if (!headers.get('from') || !headers.get('to') || !headers.get('date')) throw new Error('Complete email headers are unavailable.');
  const email = { id, subject: item.subject || '', from: headers.get('from'), to: headers.get('to'), cc: headers.get('cc') || '', date: headers.get('date'), text, attachments: (item.attachments || []).map(a => ({ id: a.id, name: a.name, mime: a.contentType, size: a.size, inline: a.isInline, kind: a.attachmentType })) };
  if (text.length > 500000 || [email.subject,email.from,email.to,email.cc,email.date].some(x => x.length > 20000)) throw new Error('Email exceeds the local preview limit.');
  return { email, snapshot: await digest(encoder.encode(JSON.stringify(email))) };
}
export async function renderBodyPdf(email) {
  const text = `From: ${email.from}\nTo: ${email.to}\nCc: ${email.cc || '(none visible)'}\nDate: ${email.date}\nSubject: ${email.subject}\n\n${email.text}`;
  // jsPDF's standard font cannot faithfully render arbitrary Unicode. Refuse rather than corrupt the document.
  if (/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/.test(text)) throw new Error('This email contains characters that cannot be faithfully rendered in the local PDF. Choose a PDF attachment instead.');
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  // The original Date header remains in the document. Generator metadata must
  // stay stable when the same exact message is opened in a new review.
  pdf.setCreationDate("D:20000101000000+00'00'");
  pdf.setFileId((await digest(encoder.encode('fcos-nom-b-body-pdf/v1\0' + text))).slice(0, 32));
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10);
  let y = 42;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const wrapped = line ? pdf.splitTextToSize(line.replace(/\t/g, '    '), 515) : [''];
    for (const part of wrapped) { if (y > 800) { pdf.addPage(); y = 42; } pdf.text(part, 40, y); y += 14; }
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}
async function attachmentBytes(office, email, source) {
  const a = availablePdfs(email.attachments).find(x => x.id === source.id);
  if (!a) throw new Error('The selected PDF is no longer available.');
  const item = current(office); if (item.itemId !== email.id) throw new Error('The email changed.');
  const value = await readResult(cb => item.getAttachmentContentAsync(a.id, cb));
  if (current(office).itemId !== email.id || value.format !== 'base64') throw new Error('The email changed or the attachment format is unsupported.');
  if (typeof value.content !== 'string') throw new Error('Invalid Outlook attachment content.');
  if (value.content.length > Math.ceil(MAX / 3) * 4) throw new Error('PDF exceeds the local preview limit.');
  let decoded;
  try {
    decoded = atob(value.content);
  } catch {
    throw new Error('Invalid Outlook attachment content.');
  }
  if (decoded.length > MAX) throw new Error('PDF exceeds the local preview limit.');
  // Validate the bytes returned for the selected Outlook attachment.
  if (decoded.length < 6 || !decoded.startsWith('%PDF-')) throw new Error('The Outlook attachment is not a PDF.');
  const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
  return { bytes, name: a.name };
}
export async function prepareSource(office, selected, source) {
  const before = await readCurrent(office);
  if (before.snapshot !== selected.snapshot) throw new Error('The email changed. Read and review it again.');
  const output = source.kind === 'body' ? { bytes: await renderBodyPdf(before.email), name: 'NOM B email body.pdf' } : await attachmentBytes(office, before.email, source);
  if (output.bytes.length > MAX) throw new Error('PDF exceeds the local preview limit.');
  const after = await readCurrent(office);
  if (after.snapshot !== selected.snapshot) throw new Error('The email changed. Read and review it again.');
  return { ...output, mime: 'application/pdf', sha256: await digest(output.bytes), sourceId: selected.snapshot, source };
}
export async function revalidateSource(office, selected, prepared) {
  const fresh = await readCurrent(office);
  if (fresh.snapshot !== selected.snapshot || prepared.sourceId !== selected.snapshot || await digest(prepared.bytes) !== prepared.sha256) throw new Error('The email or PDF changed. Review it again.');
  if (prepared.source.kind === 'attachment') {
    const currentPdf = await attachmentBytes(office, fresh.email, prepared.source);
    if (currentPdf.name !== prepared.name || await digest(currentPdf.bytes) !== prepared.sha256) throw new Error('The attachment changed. Review it again.');
  }
  if ((await readCurrent(office)).snapshot !== selected.snapshot) throw new Error('The email changed. Review it again.');
  return { ...prepared, file: new File([prepared.bytes], prepared.name, { type: prepared.mime }) };
}
