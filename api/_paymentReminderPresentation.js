const INVOICE_TABLE_TOKEN_PATTERN = /\{\{\s*invoiceTable\s*\}\}/i;

export function insertAfterAttentionSentence(content, insertContent) {
  const source = String(content || '');
  const marker = /for your attention\./i.exec(source);
  if (!marker) return `${source}${insertContent}`;
  const afterMarker = marker.index + marker[0].length;
  const rest = source.slice(afterMarker);
  const paragraphClose = /<\/p>/i.exec(rest);
  if (paragraphClose && paragraphClose.index < 300) {
    const insertAt = afterMarker + paragraphClose.index + paragraphClose[0].length;
    return `${source.slice(0, insertAt)}${insertContent}${source.slice(insertAt)}`;
  }
  return `${source.slice(0, afterMarker)}\n\n${insertContent}${source.slice(afterMarker)}`;
}

export function insertInvoiceTable(content, insertContent) {
  const source = String(content || '');
  if (INVOICE_TABLE_TOKEN_PATTERN.test(source)) {
    return source.replace(new RegExp(`<p\\b[^>]*>\\s*${INVOICE_TABLE_TOKEN_PATTERN.source}\\s*<\\/p>`, 'i'), insertContent).replace(INVOICE_TABLE_TOKEN_PATTERN, insertContent);
  }
  return insertAfterAttentionSentence(source, insertContent);
}
