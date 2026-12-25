/** Read-only invoice cash projection. The caller must supply complete, validated V2 event histories. */
public with sharing class FcosTradePaidInvoiceReportV2 {
    public class ReportException extends Exception {}
    public class EventEvidence {
        public FcosTradeCashAllocationHistoryV2.EventScope event;
        public Date cashDate;
        public List<FcosTradeCashAllocationHistoryV2.Row> rows;
    }
    public class CashLine {
        @AuraEnabled public String eventId;
        @AuraEnabled public String allocationId;
        @AuraEnabled public Date cashDate;
        @AuraEnabled public Decimal nativeAmount;
        @AuraEnabled public Decimal cashUsd;
        @AuraEnabled public Boolean pending;
    }
    public class Result {
        @AuraEnabled public Date invoiceDate;
        @AuraEnabled public String invoiceDirection;
        @AuraEnabled public String invoiceCurrencyCode;
        @AuraEnabled public Decimal invoiceNativeAmount;
        @AuraEnabled public Decimal invoiceUsdAmount;
        @AuraEnabled public List<CashLine> cashLines = new List<CashLine>();
        @AuraEnabled public Decimal nativeTotal = 0;
        @AuraEnabled public Decimal cashUsdTotal;
        @AuraEnabled public Boolean pending = false;
    }
    /** event.paymentUsd must be the verified immutable event value or verified Finance completion;
     * null means pending. History must include every allocation for each event, including other invoices.
     * This reports active applications only; it does not assert the invoice is fully paid. */
    public static Result project(String invoiceId, List<EventEvidence> evidence) {
        if (String.isBlank(invoiceId) || evidence == null || evidence.size() > 200)
            throw new ReportException('Invoice cash evidence is incomplete or too large.');
        Result result = new Result(); Decimal usdTotal = 0;
        Set<String> events = new Set<String>(); Set<String> allocations = new Set<String>();
        String invoiceCurrency; String invoiceDirection;
        for (EventEvidence item : evidence) {
            if (item == null || item.event == null || String.isBlank(item.event.eventId)
                || events.contains(item.event.eventId) || item.cashDate == null || item.rows == null)
                throw new ReportException('Invoice cash evidence is incomplete or duplicated.');
            events.add(item.event.eventId);
            if (invoiceCurrency == null) { invoiceCurrency = item.event.currencyCode; invoiceDirection = item.event.direction; }
            else if (invoiceCurrency != item.event.currencyCode || invoiceDirection != item.event.direction)
                throw new ReportException('Invoice cash evidence has inconsistent currency or direction.');
            FcosTradeCashAllocationHistoryV2.Projection history = FcosTradeCashAllocationHistoryV2.project(item.event, item.rows);
            Set<String> reversed = new Set<String>();
            for (FcosTradeCashAllocationHistoryV2.Row row : item.rows) {
                if (allocations.contains(row.id)) throw new ReportException('Duplicate allocation evidence.');
                allocations.add(row.id);
                if (row.kind == 'Reversal') reversed.add(row.reversesId);
            }
            for (Integer i = 0; i < item.rows.size(); i++) {
                FcosTradeCashAllocationHistoryV2.Row row = item.rows[i];
                if (row.kind != 'Applied' || row.invoiceId != invoiceId || reversed.contains(row.id)) continue;
                CashLine line = new CashLine(); line.eventId = item.event.eventId; line.allocationId = row.id;
                line.cashDate = item.cashDate; line.nativeAmount = row.nativeAmount;
                line.cashUsd = history.entries[i].paymentUsd; line.pending = line.cashUsd == null;
                result.cashLines.add(line); result.nativeTotal += line.nativeAmount;
                if (line.pending) result.pending = true; else usdTotal += line.cashUsd;
            }
        }
        result.cashUsdTotal = result.pending ? null : usdTotal;
        return result;
    }
}
