import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const creditAmount = new Intl.NumberFormat('en-HK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function BuyerCreditAmendmentModal({ action, open, onClose, onSubmit, busy }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!open) return;
    setAmount('');
    setReason('');
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Request buyer credit amendment</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Finance will review the change. The original Salesforce charge and issued credit note stay in place.</p>
        <p className="text-sm">Original credit <strong>{action?.currencyIsoCode || '—'} {action?.amount == null ? '—' : creditAmount.format(action.amount)}</strong></p>
        <div className="space-y-2">
          <Label htmlFor="buyer-credit-revised">Revised amount</Label>
          <Input id="buyer-credit-revised" type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} disabled={busy} />
          <Label htmlFor="buyer-credit-amendment-reason">Reason</Label>
          <Textarea id="buyer-credit-amendment-reason" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} disabled={busy} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => onSubmit(amount, reason)} disabled={busy || !amount || !reason.trim()}>Send for Finance review</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function DisputeHandoffPanel({ handoffs, warning, busy, canAccount, onRetry, amendmentActions, onAmend }) {
  const needsRetry = handoffs.some(item => ['failed', 'pending'].includes(item.salesforce) || ['failed', 'pending'].includes(item.email));
  return (
    <>
      {(handoffs.length > 0 || warning) && (
        <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label="Dispute handoff">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">Salesforce and email handoff</span>
            {canAccount && needsRetry && (
              <Button size="sm" variant="outline" type="button" disabled={busy} onClick={onRetry}>
                Check and retry pending handoffs
              </Button>
            )}
          </div>
          {warning && <p className="text-amber-800" role="status">{warning}</p>}
          {handoffs.slice(0, 3).map(item => (
            <div key={item.id} className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <span>{item.type.replaceAll('_', ' ')}</span>
              <span>Salesforce {item.salesforce === 'complete' ? 'verified' : item.salesforce.replaceAll('_', ' ')}</span>
              <span>Email {item.email === 'complete' ? 'accepted' : item.email.replaceAll('_', ' ')}</span>
              {['uncertain', 'processing'].includes(item.email) && <span>Check the original delivery before any resend.</span>}
            </div>
          ))}
        </section>
      )}
      {canAccount && amendmentActions.map(action => (
        <Button key={action.id} type="button" size="sm" variant="outline" disabled={busy} onClick={() => onAmend(action)}>
          Request buyer credit amendment
        </Button>
      ))}
    </>
  );
}
