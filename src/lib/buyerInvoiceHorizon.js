export const DEFAULT_BUYER_INVOICE_DAYS_AHEAD = 7;

export function buyerInvoiceDaysAhead(value) {
  const days = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  return Number.isFinite(days) ? Math.max(0, Math.min(Math.trunc(days), 365)) : DEFAULT_BUYER_INVOICE_DAYS_AHEAD;
}

export function overdueSeverity(daysUntilDue) {
  if (daysUntilDue == null || Number(daysUntilDue) > 0) return null;
  const overdueDays = Math.abs(Number(daysUntilDue));
  if (overdueDays >= 14) return 'red';
  if (overdueDays >= 7) return 'orange';
  return 'yellow';
}

export function overdueDisplayValue(daysUntilDue) {
  if (daysUntilDue == null) return '-';
  const overdue = -Number(daysUntilDue);
  const value = Object.is(overdue, -0) ? 0 : overdue;
  return value.toLocaleString();
}
