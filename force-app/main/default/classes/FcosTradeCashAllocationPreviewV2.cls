/** Reviewed same-currency application on the versioned cash ledger. */
public with sharing class FcosTradeCashAllocationPreviewV2 {
    private static String authorizedInsert;
    private static final Integer MAX_EVENT_ALLOCATIONS = 200;

    public class PreviewException extends Exception {}
    public class ReviewRequiredException extends Exception {}
    public class Preview {
        @AuraEnabled public Id eventId;
        @AuraEnabled public Id invoiceId;
        @AuraEnabled public String currencyCode;
        @AuraEnabled public Decimal nativeAmount;
        @AuraEnabled public Decimal cashNativeRemaining;
        @AuraEnabled public Decimal invoiceNativeRemaining;
        @AuraEnabled public Decimal paymentUsd;
        @AuraEnabled public Decimal invoiceCarryingUsd;
        @AuraEnabled public Decimal settlementFxUsd;
        @AuraEnabled public Boolean pending;
        @AuraEnabled public String fingerprint;
        private Integer nextSequence;
    }
    /** Complete existence checks are scoped only after USER_MODE invoice and STEM access have passed. */
    @TestVisible private without sharing class ScopedHistory {
        public Trade_Cash_Allocation__c existing(Id eventId, Id invoiceId, Boolean supplier, String operationKey) {
            String parent = supplier ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
            List<Trade_Cash_Allocation__c> rows = Database.query(
                'SELECT Id, Kind__c, FX_Valuation_Basis__c, Request_Fingerprint__c FROM Trade_Cash_Allocation__c'
                + ' WHERE Cash_Event__c=:eventId AND '+parent+'=:invoiceId AND Operation_Id__c=:operationKey LIMIT 1',
                AccessLevel.SYSTEM_MODE);
            return rows.isEmpty() ? null : rows[0];
        }

        @TestVisible private List<Trade_Cash_Allocation__c> verifiedRows(Id eventId, Id invoiceId, Boolean supplier) {
            String parent = supplier ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
            String invoiceType = supplier ? 'Supplier_Invoice__c' : 'Invoice__c';
            String original = supplier ? 'Original_Supplier_Invoice__c' : 'Original_Invoice__c';
            if (!Database.query('SELECT Id FROM Payment__c WHERE Cash_Event__c=:eventId OR '+parent+'=:invoiceId LIMIT 1').isEmpty()
                || !Database.query('SELECT Id FROM Trade_Cash_Event__c WHERE Original_Cash_Event__c=:eventId LIMIT 1').isEmpty()
                || !Database.query('SELECT Id FROM '+invoiceType+' WHERE '+original+'=:invoiceId LIMIT 1').isEmpty()) {
                throw new PreviewException('Existing payment, refund or credit evidence requires reconciliation before preview.');
            }
            return Database.query('SELECT Id, Cash_Event__c, Buyer_Invoice__c, Supplier_Invoice__c,'
                + ' Payment__c, Kind__c, Reverses_Allocation__c, Event_Sequence__c, Operation_Id__c, Request_Fingerprint__c,'
                + ' FX_Valuation_Basis__c, FX_Native_Currency__c, Allocated_Native_Amount__c, Bank_Native_Allocation__c,'
                + ' Allocated_Cash_USD__c, Invoice_Carrying_USD__c, Settlement_FX_USD__c,'
                + ' Cash_Event__r.STEM__c, Cash_Event__r.Party__c, Cash_Event__r.Direction__c, Cash_Event__r.Trade_FX_Side__c,'
                + ' Cash_Event__r.FX_Valuation_Basis__c, Cash_Event__r.FX_Native_Currency__c, Cash_Event__r.Kind__c'
                + ' FROM Trade_Cash_Allocation__c WHERE Cash_Event__c=:eventId OR '+parent+'=:invoiceId'
                + ' ORDER BY Event_Sequence__c ASC NULLS FIRST, Id ASC LIMIT 201', AccessLevel.SYSTEM_MODE);
        }
    }

    @TestVisible private class Position {
        public FcosTradeCashAllocationV2.Remaining balances;
        public FcosTradeCashAllocationHistoryV2.Projection history;
    }

    @TestVisible private static Position projectPosition(
        Trade_Cash_Event__c cash, Id invoiceId, Decimal invoiceNative, Decimal invoiceUsd, Decimal cashUsd,
        List<Trade_Cash_Allocation__c> rows
    ) {
        if (rows == null || rows.size() > 200 || invoiceNative == null || invoiceUsd == null) {
            throw new PreviewException('The allocation history is too large or incomplete to verify.');
        }
        List<FcosTradeCashAllocationHistoryV2.Row> historyRows = new List<FcosTradeCashAllocationHistoryV2.Row>();
        Boolean supplier = invoiceId.getSObjectType() == Supplier_Invoice__c.SObjectType;
        Decimal remainingInvoiceNative = invoiceNative, remainingInvoiceUsd = invoiceUsd;
        Map<Id,Trade_Cash_Allocation__c> invoiceApplications = new Map<Id,Trade_Cash_Allocation__c>();
        List<Trade_Cash_Allocation__c> invoiceReversals = new List<Trade_Cash_Allocation__c>();
        for (Trade_Cash_Allocation__c row : rows) {
            Id rowInvoice = supplier ? row.Supplier_Invoice__c : row.Buyer_Invoice__c;
            Boolean sameEvent = row.Cash_Event__c == cash.Id;
            if (row.Id == null || (!sameEvent && rowInvoice != invoiceId) || rowInvoice == null
                || (supplier ? row.Buyer_Invoice__c : row.Supplier_Invoice__c) != null
                || row.Payment__c != null || !FcosTradeValuation.CASH_BASIS.equals(row.FX_Valuation_Basis__c)
                || row.Event_Sequence__c == null || row.Event_Sequence__c < 1 || row.Event_Sequence__c > 200
                || !Pattern.matches('[a-f0-9]{64}', row.Request_Fingerprint__c == null ? '' : row.Request_Fingerprint__c)
                || String.isBlank(row.Operation_Id__c)) {
                throw new PreviewException('Existing cash application evidence is outside the reviewed event sequence.');
            }
            if (!sameEvent) assertComparableCashEvent(cash, row.Cash_Event__r);
            if (rowInvoice == invoiceId) {
                if (row.Allocated_Native_Amount__c == null || row.Invoice_Carrying_USD__c == null
                    || row.FX_Native_Currency__c != cash.FX_Native_Currency__c
                    || row.Allocated_Native_Amount__c != row.Bank_Native_Allocation__c) {
                    throw new PreviewException('The invoice application history is incomplete.');
                }
                if ('Applied'.equals(row.Kind__c) && row.Reverses_Allocation__c == null
                    && row.Allocated_Native_Amount__c > 0 && row.Invoice_Carrying_USD__c >= 0) {
                    invoiceApplications.put(row.Id, row);
                } else if ('Reversal'.equals(row.Kind__c)) {
                    invoiceReversals.add(row);
                } else {
                    throw new PreviewException('The invoice application has an unsupported history entry.');
                }
                remainingInvoiceNative -= row.Allocated_Native_Amount__c;
                remainingInvoiceUsd -= row.Invoice_Carrying_USD__c;
            }
            if (!sameEvent) continue;
            FcosTradeCashAllocationHistoryV2.Row value = new FcosTradeCashAllocationHistoryV2.Row();
            value.id = String.valueOf(row.Id);
            value.eventId = String.valueOf(row.Cash_Event__c);
            value.invoiceId = String.valueOf(rowInvoice);
            value.sequence = row.Event_Sequence__c.intValue();
            value.kind = row.Kind__c;
            value.reversesId = row.Reverses_Allocation__c == null ? null : String.valueOf(row.Reverses_Allocation__c);
            value.currencyCode = row.FX_Native_Currency__c;
            value.direction = cash.Direction__c;
            value.nativeAmount = row.Allocated_Native_Amount__c;
            value.bankNativeAmount = row.Bank_Native_Allocation__c;
            value.carryingUsd = row.Invoice_Carrying_USD__c;
            value.paymentUsd = row.Allocated_Cash_USD__c;
            value.settlementFxUsd = row.Settlement_FX_USD__c;
            historyRows.add(value);
        }
        Set<Id> reversed = new Set<Id>();
        for (Trade_Cash_Allocation__c row : invoiceReversals) {
            Trade_Cash_Allocation__c original = invoiceApplications.get(row.Reverses_Allocation__c);
            if (original == null || reversed.contains(original.Id) || row.Cash_Event__c != original.Cash_Event__c
                || row.Event_Sequence__c <= original.Event_Sequence__c
                || row.Allocated_Native_Amount__c != -original.Allocated_Native_Amount__c
                || row.Invoice_Carrying_USD__c != -original.Invoice_Carrying_USD__c) {
                throw new PreviewException('The invoice reversal does not match its original application.');
            }
            reversed.add(original.Id);
        }
        if (remainingInvoiceNative < 0 || remainingInvoiceNative > invoiceNative
            || remainingInvoiceUsd < 0 || remainingInvoiceUsd > invoiceUsd) {
            throw new PreviewException('The invoice application history exceeds the original invoice.');
        }
        FcosTradeCashAllocationHistoryV2.EventScope event = new FcosTradeCashAllocationHistoryV2.EventScope();
        event.eventId = String.valueOf(cash.Id); event.currencyCode = cash.FX_Native_Currency__c; event.direction = cash.Direction__c;
        event.nativeAmount = cash.Cash_Native_Amount__c; event.paymentUsd = cashUsd;
        event.completeHistory = true; event.serializedSequenceProven = true;
        FcosTradeCashAllocationHistoryV2.Projection history = FcosTradeCashAllocationHistoryV2.project(event, historyRows);
        FcosTradeCashAllocationV2.Remaining remaining = new FcosTradeCashAllocationV2.Remaining();
        remaining.cashNative = history.nativeRemaining; remaining.bankNative = history.nativeRemaining; remaining.cashUsd = history.usdRemaining;
        remaining.invoiceNative = remainingInvoiceNative; remaining.invoiceCarryingUsd = remainingInvoiceUsd;
        Position result = new Position();
        result.balances=remaining; result.history=history;
        return result;
    }

    private static void assertComparableCashEvent(Trade_Cash_Event__c current, Trade_Cash_Event__c other) {
        if (other == null || other.STEM__c != current.STEM__c || other.Party__c != current.Party__c
            || other.Trade_FX_Side__c != current.Trade_FX_Side__c || other.Direction__c != current.Direction__c
            || other.FX_Native_Currency__c != current.FX_Native_Currency__c
            || !FcosTradeValuation.CASH_BASIS.equals(other.FX_Valuation_Basis__c) || !'Payment'.equals(other.Kind__c)) {
            throw new PreviewException('Another cash application does not match this invoice and trading side.');
        }
    }

    /** A replay can recover the original row even after the event has been fully allocated. */
    public static Id record(Id stemId, Id eventId, Id invoiceId, Decimal nativeAmount, String reviewedFingerprint, String operationKey) {
        if (nativeAmount == null || nativeAmount <= 0 || nativeAmount != nativeAmount.setScale(2)) {
            throw new PreviewException('Enter a positive allocation in the original currency using two decimal places.');
        }
        return recordReviewed(stemId, eventId, invoiceId, nativeAmount, null, reviewedFingerprint, operationKey);
    }

    public static Id recordReversal(Id stemId, Id eventId, Id invoiceId, Id allocationId, String reviewedFingerprint, String operationKey) {
        assertAllocationId(allocationId);
        return recordReviewed(stemId, eventId, invoiceId, null, allocationId, reviewedFingerprint, operationKey);
    }

    private static Id recordReviewed(Id stemId, Id eventId, Id invoiceId, Decimal nativeAmount, Id reversesId,
        String reviewedFingerprint, String operationKey) {
        FcosTradeCashService.requireV2Access();
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        if (String.isBlank(operationKey)
            || !Pattern.matches('[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}', operationKey)
            || String.isBlank(reviewedFingerprint) || !Pattern.matches('[a-f0-9]{64}', reviewedFingerprint)) {
            throw new PreviewException('Review an exact cash application and keep its stable operation ID.');
        }
        operationKey = operationKey.toLowerCase();
        SObject invoice = scopedInvoice(stemId, invoiceId, true);
        Trade_Cash_Event__c cash = FcosTradeCashStore.v2Event(stemId, eventId, true);
        Boolean supplier = invoiceId.getSObjectType() == Supplier_Invoice__c.SObjectType;
        String kind = reversesId == null ? 'Applied' : 'Reversal';
        String request = digest(new List<Object>{'record-cash-application-v2', UserInfo.getUserId(), stemId, eventId, invoiceId,
            scaled(nativeAmount, 2), reversesId, reviewedFingerprint, operationKey});
        Trade_Cash_Allocation__c prior = new ScopedHistory().existing(eventId, invoiceId, supplier, operationKey);
        if (prior != null) {
            if (kind.equals(prior.Kind__c) && FcosTradeValuation.CASH_BASIS.equals(prior.FX_Valuation_Basis__c)
                && request.equals(prior.Request_Fingerprint__c)) return prior.Id;
            throw new PreviewException('This operation ID belongs to a different cash application.');
        }
        Preview selected;
        try {
            selected=review(stemId, cash, invoice, nativeAmount, reversesId);
        } catch (Exception error) {
            // The locked exact-operation read already found no row. These are deterministic review failures before DML.
            if (error instanceof PreviewException || error instanceof FcosTradeCashAllocationV2.AllocationException
                || error instanceof FcosTradeCashAllocationHistoryV2.HistoryException) {
                throw new ReviewRequiredException('Cash application details changed. Review the available balances again.');
            }
            throw error;
        }
        if (!reviewedFingerprint.equals(selected.fingerprint) || selected.nextSequence > MAX_EVENT_ALLOCATIONS) {
            throw new ReviewRequiredException('Cash balances or approved evidence changed. Review the allocation again.');
        }
        Trade_Cash_Allocation__c row = new Trade_Cash_Allocation__c(Cash_Event__c=eventId,
            Kind__c=kind, Reverses_Allocation__c=reversesId, Currency__c='USD', FX_Native_Currency__c=selected.currencyCode,
            FX_Valuation_Basis__c=FcosTradeValuation.CASH_BASIS, Event_Sequence__c=selected.nextSequence,
            Allocation_Date__c=FcosTradeValuation.hongKongDate(System.now()),
            Allocated_Native_Amount__c=selected.nativeAmount, Bank_Native_Allocation__c=selected.nativeAmount,
            Allocated_Cash_USD__c=selected.paymentUsd, Invoice_Carrying_USD__c=selected.invoiceCarryingUsd,
            Settlement_FX_USD__c=selected.settlementFxUsd, Operation_Id__c=operationKey, Request_Fingerprint__c=request);
        row.put(supplier ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c', invoiceId);
        authorizedInsert = insertProof(row);
        try {
            Database.insert(row, true, AccessLevel.SYSTEM_MODE);
        } finally {
            authorizedInsert = null;
        }
        return row.Id;
    }

    public static Boolean consumeAuthorizedInsert(Trade_Cash_Allocation__c row) {
        if (authorizedInsert == null || !authorizedInsert.equals(insertProof(row))) return false;
        authorizedInsert = null;
        return true;
    }

    private static String insertProof(Trade_Cash_Allocation__c row) {
        return digest(new List<Object>{UserInfo.getUserId(), row.Cash_Event__c, row.Buyer_Invoice__c, row.Supplier_Invoice__c,
            row.Payment__c, row.Kind__c, row.Currency__c, row.FX_Native_Currency__c, row.FX_Valuation_Basis__c,
            scaled(row.Event_Sequence__c, 0), row.Allocation_Date__c, row.Reverses_Allocation__c,
            scaled(row.Allocated_Native_Amount__c, 2), scaled(row.Allocated_HKD__c, 2), scaled(row.Bank_Native_Allocation__c, 2),
            scaled(row.Allocated_Cash_USD__c, 2), scaled(row.Invoice_Carrying_USD__c, 2), scaled(row.Settlement_FX_USD__c, 2),
            row.Operation_Id__c, row.Request_Fingerprint__c});
    }

    private static Decimal scaled(Decimal value, Integer scale) {
        return value == null ? null : value.setScale(scale);
    }

    private static String digest(List<Object> terms) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(terms))));
    }

    @AuraEnabled
    public static Preview preview(Id stemId, Id eventId, Id invoiceId, Decimal nativeAmount) {
        FcosTradeCashService.requireV2Access();
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        return review(stemId, FcosTradeCashStore.v2Event(stemId, eventId, false), scopedInvoice(stemId, invoiceId, false), nativeAmount, null);
    }

    public static Preview previewReversal(Id stemId, Id eventId, Id invoiceId, Id allocationId) {
        FcosTradeCashService.requireV2Access();
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        assertAllocationId(allocationId);
        return review(stemId, FcosTradeCashStore.v2Event(stemId, eventId, false), scopedInvoice(stemId, invoiceId, false), null, allocationId);
    }

    private static void assertAllocationId(Id allocationId) {
        if (allocationId == null || allocationId.getSObjectType() != Trade_Cash_Allocation__c.SObjectType) {
            throw new PreviewException('Select an exact existing cash application.');
        }
    }

    private static SObject scopedInvoice(Id stemId, Id invoiceId, Boolean lockInvoice) {
        if (invoiceId == null || (invoiceId.getSObjectType() != Invoice__c.SObjectType
            && invoiceId.getSObjectType() != Supplier_Invoice__c.SObjectType)) {
            throw new PreviewException('Select a visible invoice and cash event.');
        }
        Boolean supplier = invoiceId.getSObjectType() == Supplier_Invoice__c.SObjectType;
        String invoiceType = supplier ? 'Supplier_Invoice__c' : 'Invoice__c';
        String fields = 'Id,STEM__c,STEM__r.Account__c,Proforma__c,Document_Currency__c,Document_FX_Side__c,'
            + 'Document_FX_Rate__c,Document_FX_Revision__c,Document_FX_Fingerprint__c,Document_Native_Amount__c,FX_Native_Currency__c,'
            + 'FX_Valuation_Basis__c,FX_Valuation_Date__c,Invoice_Date__c,'
            + (supplier ? 'Supplier__c,Invoice_Amount__c,Invoice_File__c,Original_Supplier_Invoice__c'
                        : 'Amount__c,File__c,Deprecated__c,Original_Invoice__c');
        String scope = ' FROM '+invoiceType+' WHERE Id=:invoiceId AND STEM__c=:stemId';
        List<SObject> visible;
        try {
            visible = Database.query('SELECT Id'+scope, AccessLevel.USER_MODE);
        } catch (QueryException denied) { throw new PreviewException('The selected invoice is unavailable.'); }
        if (visible.size() != 1) throw new PreviewException('The selected invoice is unavailable.');
        // Internal financial evidence stays scoped to the confirmed Finance role and exact visible invoice.
        List<SObject> invoices = Database.query('SELECT '+fields+scope+(lockInvoice ? ' FOR UPDATE' : ''), AccessLevel.SYSTEM_MODE);
        if (invoices.size() != 1) throw new PreviewException('The selected invoice is unavailable.');
        return invoices[0];
    }

    private static Preview review(Id stemId, Trade_Cash_Event__c cash, SObject invoice, Decimal nativeAmount, Id reversesId) {
        Id eventId = cash.Id, invoiceId = invoice.Id;
        Boolean supplier = invoiceId.getSObjectType() == Supplier_Invoice__c.SObjectType;
        List<Trade_Cash_Allocation__c> rows = new ScopedHistory().verifiedRows(eventId, invoiceId, supplier);
        Map<Id, Trade_Cash_Valuation__c> completions = FcosTradeCashStore.v2ReportCompletions(stemId, new Set<Id>{eventId});
        Trade_Cash_Valuation__c completion = completions.get(eventId);
        if (cash.Cash_USD_Amount__c != null && completion != null) throw new PreviewException('Duplicate cash valuation evidence.');
        Decimal usd = cash.Cash_USD_Amount__c;
        if (completion != null) {
            if (completion.Event_Key__c != String.valueOf(eventId)) throw new PreviewException('The cash valuation evidence is inconsistent.');
            usd = FcosTradeCashValuationV2.storedCompletion(cash, completion).valuation.accountingUsd;
        } else if (usd == null) FcosTradeCashValuationV2.pendingOriginalFingerprint(cash);
        Position current = projectPosition(cash, invoiceId,
            (Decimal)invoice.get('Document_Native_Amount__c'),
            (Decimal)invoice.get(supplier ? 'Invoice_Amount__c' : 'Amount__c'), usd, rows);
        FcosTradeCashAllocationV2.Remaining remaining = current.balances;
        FcosTradeCashAllocationV2.Application application = reversesId == null
            ? FcosTradeCashAllocationV2.apply(cash, invoice, completion, remaining, nativeAmount)
            : exactReversal(cash, invoice, supplier, reversesId, rows, current.history);
        Preview result = new Preview(); result.eventId = eventId; result.invoiceId = invoiceId; result.currencyCode = application.currencyCode;
        result.nativeAmount = application.nativeAmount; result.cashNativeRemaining = remaining.cashNative; result.invoiceNativeRemaining = remaining.invoiceNative;
        result.paymentUsd = application.paymentUsd; result.invoiceCarryingUsd = application.invoiceCarryingUsd;
        result.settlementFxUsd = application.settlementFxUsd; result.pending = application.paymentUsd == null;
        result.nextSequence = 1;
        for (Trade_Cash_Allocation__c row : rows) {
            if (row.Cash_Event__c == eventId) result.nextSequence++;
        }
        result.fingerprint = digest(new List<Object>{'review-cash-application-v2', UserInfo.getUserId(), stemId, eventId, invoiceId,
            result.currencyCode, result.nativeAmount, result.cashNativeRemaining, result.invoiceNativeRemaining,
            result.paymentUsd, result.invoiceCarryingUsd, result.settlementFxUsd, reversesId, cash.Payment_Date__c,
            cash.Request_Fingerprint__c, invoice.get('Document_FX_Fingerprint__c'),
            completion == null ? null : completion.Completion_Fingerprint__c, rows});
        return result;
    }
    private static FcosTradeCashAllocationV2.Application exactReversal(Trade_Cash_Event__c cash, SObject invoice,
        Boolean supplier, Id reversesId, List<Trade_Cash_Allocation__c> rows, FcosTradeCashAllocationHistoryV2.Projection history) {
        Trade_Cash_Allocation__c original;
        Boolean reversed = false;
        for (Trade_Cash_Allocation__c row : rows) {
            if (row.Id == reversesId && row.Cash_Event__c == cash.Id
                && (supplier ? row.Supplier_Invoice__c : row.Buyer_Invoice__c) == invoice.Id) original = row;
            if (row.Reverses_Allocation__c == reversesId) reversed=true;
        }
        if (original == null || reversed) throw new PreviewException('This exact application is unavailable or already reversed.');
        for (FcosTradeCashAllocationHistoryV2.Entry projected : history.entries) {
            if (projected.id == String.valueOf(reversesId)) {
                Trade_Cash_Allocation__c effective = original.clone(true,false,false,false);
                effective.Allocated_Cash_USD__c=projected.paymentUsd;
                effective.Settlement_FX_USD__c=projected.settlementFxUsd;
                return FcosTradeCashAllocationV2.reverse(cash,invoice,effective,false);
            }
        }
        throw new PreviewException('The original application valuation is unavailable.');
    }
}
