@IsTest
private class FcosTradePaidInvoiceReportV2Test {
    private static FcosTradePaidInvoiceReportV2.EventEvidence event(String id, Date day, Decimal usd, Decimal amount) {
        FcosTradePaidInvoiceReportV2.EventEvidence e = new FcosTradePaidInvoiceReportV2.EventEvidence();
        e.cashDate = day; e.rows = new List<FcosTradeCashAllocationHistoryV2.Row>();
        e.event = new FcosTradeCashAllocationHistoryV2.EventScope();
        e.event.eventId = id; e.event.currencyCode = 'EUR'; e.event.direction = 'Sell';
        e.event.nativeAmount = amount; e.event.paymentUsd = usd;
        e.event.completeHistory = true; e.event.serializedSequenceProven = true;
        return e;
    }
    private static void apply(FcosTradePaidInvoiceReportV2.EventEvidence e, String id, String invoice, Decimal nativeAmount, Decimal carrying, Decimal usd) {
        FcosTradeCashAllocationHistoryV2.Row row = new FcosTradeCashAllocationHistoryV2.Row();
        row.id = id; row.eventId = e.event.eventId; row.invoiceId = invoice; row.sequence = e.rows.size()+1;
        row.kind = 'Applied'; row.currencyCode = 'EUR'; row.direction = 'Sell'; row.nativeAmount = nativeAmount;
        row.bankNativeAmount = nativeAmount; row.carryingUsd = carrying; row.paymentUsd = usd;
        row.settlementFxUsd = usd == null ? null : usd-carrying; e.rows.add(row);
    }
    @IsTest static void separateDatesAndPendingCompletion() {
        FcosTradePaidInvoiceReportV2.EventEvidence a = event('a', Date.newInstance(2026,1,2), 110, 100);
        apply(a,'a1','invoice',100,105,110);
        FcosTradePaidInvoiceReportV2.EventEvidence b = event('b', Date.newInstance(2026,2,3), null, 50);
        apply(b,'b1','invoice',50,52,null);
        FcosTradePaidInvoiceReportV2.Result p = FcosTradePaidInvoiceReportV2.project('invoice', new List<FcosTradePaidInvoiceReportV2.EventEvidence>{a,b});
        System.assertEquals(150,p.nativeTotal); System.assertEquals(null,p.cashUsdTotal); System.assert(p.pending);
        System.assertEquals(Date.newInstance(2026,1,2),p.cashLines[0].cashDate);
        System.assertEquals(Date.newInstance(2026,2,3),p.cashLines[1].cashDate);
        b.event.paymentUsd = 60; // verified completion supplied by caller
        p = FcosTradePaidInvoiceReportV2.project('invoice', new List<FcosTradePaidInvoiceReportV2.EventEvidence>{a,b});
        System.assertEquals(170,p.cashUsdTotal); System.assertEquals(false,p.pending);
        System.assertEquals(60,p.cashLines[1].cashUsd);
    }
    @IsTest static void fullEventHistoryAndReversal() {
        FcosTradePaidInvoiceReportV2.EventEvidence a = event('a', Date.newInstance(2026,1,2), 110, 100);
        apply(a,'a1','other',40,42,44); apply(a,'a2','invoice',60,63,66);
        FcosTradeCashAllocationHistoryV2.Row r = new FcosTradeCashAllocationHistoryV2.Row();
        r.id='r'; r.eventId='a'; r.invoiceId='invoice'; r.sequence=3; r.kind='Reversal'; r.reversesId='a2';
        r.currencyCode='EUR'; r.direction='Sell'; r.nativeAmount=-60; r.bankNativeAmount=-60;
        r.carryingUsd=-63; r.paymentUsd=-66; r.settlementFxUsd=-3; a.rows.add(r);
        FcosTradePaidInvoiceReportV2.Result p=FcosTradePaidInvoiceReportV2.project('invoice',new List<FcosTradePaidInvoiceReportV2.EventEvidence>{a});
        System.assertEquals(0,p.cashLines.size()); System.assertEquals(0,p.nativeTotal); System.assertEquals(0,p.cashUsdTotal);
    }
    @IsTest static void rejectsDuplicateOrIncompleteEvidence() {
        FcosTradePaidInvoiceReportV2.EventEvidence a=event('a',Date.today(),110,100); apply(a,'a1','invoice',100,105,110);
        Boolean rejected=false;
        try { FcosTradePaidInvoiceReportV2.project('invoice',new List<FcosTradePaidInvoiceReportV2.EventEvidence>{a,a}); }
        catch (FcosTradePaidInvoiceReportV2.ReportException ex) { rejected=true; }
        System.assert(rejected);
        a.event.completeHistory=false; rejected=false;
        try { FcosTradePaidInvoiceReportV2.project('invoice',new List<FcosTradePaidInvoiceReportV2.EventEvidence>{a}); }
        catch (FcosTradeCashAllocationHistoryV2.HistoryException ex) { rejected=true; }
        System.assert(rejected);
    }
}
