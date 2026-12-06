/** Captures actual cash through the Payment record and keeps its valuation separate from invoice carrying USD. */
public without sharing class FcosStaffPaymentFxService {
    private static final Set<String> CASH_TYPES = new Set<String>{'Payable','Receivable','Payable_Remittance','Receivable_Remittance'};
    private static final Boolean HAS_RECORD_CURRENCY =
        Payment__c.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode');
    private static final Set<String> CURRENCIES = new Set<String>{'USD','EUR','HKD'};
    private static final List<String> CAPTURE = new List<String>{
        'FX_Native_Currency__c','Payment_Native_Amount__c','Staff_Cash_Recorded__c','Staff_Cash_Key__c',
        'Staff_Cash_Sequence__c','Payment_Date_USD__c','Payment_FX_Effective_From__c','Payment_FX_Effective_To__c'
    };
    private static final List<String> VALUATION = new List<String>{
        'Payment_Date_USD__c','Payment_FX_Rate__c','Payment_FX_Revision__c',
        'Payment_FX_Effective_From__c','Payment_FX_Effective_To__c'
    };
    private static final List<String> SOURCE = new List<String>{
        'RecordTypeId','STEM__c','Account__c','Date__c','Bank__c','Reference__c','CurrencyIsoCode',
        'Remittance__c','Buyer_Invoice__c','Supplier_Invoice__c','Cash_Event__c','FX_Native_Currency__c',
        'Payment_Native_Amount__c','Staff_Cash_Sequence__c','Staff_Cash_Key__c','FX_Valuation_Basis__c','Staff_Cash_Recorded__c',
        'Payment_Operation_Id__c','Payment_Request_Fingerprint__c','Payment_Currency__c','Payment_HKD_Amount__c',
        'Bank_Currency__c','Bank_Native_Amount__c','Bank_FX_Evidence__c','Payment_FX_Effective_At__c',
        'Invoice_Carrying_USD__c','Settlement_FX_USD__c','Is_Deposit__c',
        'Auto_Planned_Deposit__c','Commission_Invoice__c','Volume_Discount__c','Is_Volume_Discount__c'
    };
    private static Set<Id> completing = new Set<Id>();
    private static Set<Id> rollingUp = new Set<Id>();

    public static Boolean enabled() {
        Fcos_Trading_FX_Setting__c setting = Fcos_Trading_FX_Setting__c.getOrgDefaults();
        return setting != null && setting.Valuation_V2_Enabled__c == true && setting.Staff_Payment_FX_Enabled__c == true;
    }

    public static void requireLegacyCapture(Boolean refund) {
        if (refund == true || !enabled()) return;
        String message = 'Record new actual cash in the existing Payment or remittance workflow.';
        AuraHandledException retired = new AuraHandledException(message);
        retired.setMessage(message);
        throw retired;
    }

    public static Boolean isStaffRecord(Payment__c row) {
        return row != null && row.Staff_Cash_Recorded__c == true && row.FX_Native_Currency__c != null
            && FcosTradeValuation.CASH_BASIS.equals(row.FX_Valuation_Basis__c);
    }

    private static String typeName(Payment__c row) {
        Schema.RecordTypeInfo info = Payment__c.SObjectType.getDescribe().getRecordTypeInfosById().get(row.RecordTypeId);
        return info == null ? null : info.getDeveloperName();
    }

    private static Boolean isHeader(Payment__c row) {
        return new Set<String>{'Payable_Remittance','Receivable_Remittance'}.contains(typeName(row));
    }

    public static Boolean rollupAuthorized(Payment__c row) { return rollingUp.contains(row.Id); }

    public static void updateRemittanceCarrying(List<Payment__c> remittances) {
        for (Payment__c row : remittances) rollingUp.add(row.Id);
        try { Database.update(remittances,true,AccessLevel.SYSTEM_MODE); }
        finally { for (Payment__c row : remittances) rollingUp.remove(row.Id); }
    }

    private static Boolean changed(Payment__c row, Payment__c prior, List<String> fields) {
        Map<String,Object> current = row.getPopulatedFieldsAsMap();
        Map<String,Object> old = prior == null ? new Map<String,Object>() : prior.getPopulatedFieldsAsMap();
        for (String field : fields) {
            if (field == 'Staff_Cash_Recorded__c') {
                if ((current.get(field) == true) != (old.get(field) == true)) return true;
            } else if (current.get(field) != old.get(field)) return true;
        }
        return false;
    }

    public static void beforeSave(List<Payment__c> rows, Map<Id,Payment__c> priorRows) {
        List<Payment__c> candidates = new List<Payment__c>();
        Set<Id> parents = new Set<Id>();
        for (Payment__c row : rows) {
            Payment__c prior = priorRows == null ? null : priorRows.get(row.Id);
            if (isStaffRecord(prior)) {
                if (changed(row,prior,SOURCE) || (row.Amount__c != prior.Amount__c && !rollupAuthorized(row))
                    || (changed(row,prior,VALUATION) && !completing.contains(row.Id))) {
                    row.addError('Actual payment and rate evidence is immutable. Use the governed correction workflow.');
                }
                continue;
            }
            if (!changed(row,prior,CAPTURE)) {
                if (row.Remittance__c != null && (prior == null || row.Remittance__c != prior.Remittance__c)) parents.add(row.Remittance__c);
                continue;
            }
            if (prior != null || !enabled()) {
                row.addError('Actual cash evidence can only be captured on new payments while staff payment valuation is enabled.');
                continue;
            }
            try {
                validateNew(row);
                candidates.add(row);
                if (row.Remittance__c != null) parents.add(row.Remittance__c);
            } catch (FcosTradeValuation.InvalidValuationException invalid) {
                row.addError(invalid.getMessage());
            }
        }
        Map<Id,Payment__c> parentRows = readParents(parents);
        for (Payment__c row : rows) {
            if (row.Remittance__c != null && isStaffRecord(parentRows.get(row.Remittance__c))
                && !candidates.contains(row) && !isStaffRecord(row) && !row.hasErrors()) {
                row.addError('Enter the allocation amount and currency for this actual-cash remittance.');
            }
        }
        if (candidates.isEmpty()) return;
        validateInvoiceCarrying(candidates);
        preventExistingCashDuplicates(candidates);
        validateAllocations(candidates,parentRows);
        for (Payment__c row : candidates) {
            if (row.hasErrors()) continue;
            if (row.Amount__c == null && !isHeader(row) && row.FX_Native_Currency__c == 'USD') row.Amount__c = row.Payment_Native_Amount__c;
            row.FX_Valuation_Basis__c = FcosTradeValuation.CASH_BASIS;
            row.Staff_Cash_Recorded__c = true;
            if (row.Remittance__c == null) {
                row.Staff_Cash_Key__c = EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',Blob.valueOf(JSON.serialize(
                    new List<Object>{row.Account__c,row.Date__c,typeName(row).startsWith('Payable') ? 'Buy' : 'Sell',
                        row.Bank__c,row.Reference__c.trim().toLowerCase()}
                ))));
                if (row.FX_Native_Currency__c == 'USD') row.Payment_Date_USD__c = row.Payment_Native_Amount__c;
            }
        }
    }

    private static void validateNew(Payment__c row) {
        if (row.FX_Native_Currency__c == 'USD' && row.Payment_Native_Amount__c == null && !isHeader(row))
            row.Payment_Native_Amount__c = row.Amount__c;
        if (!FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement')
            || !CASH_TYPES.contains(typeName(row)) || !CURRENCIES.contains(row.FX_Native_Currency__c)
            || row.Date__c == null || row.Date__c > FcosTradeValuation.hongKongDate(System.now())
            || row.Payment_Native_Amount__c == null || row.Payment_Native_Amount__c == 0 || row.Account__c == null
            || row.Payment_Native_Amount__c.setScale(2,RoundingMode.HALF_UP) != row.Payment_Native_Amount__c
            || !usdAccountingCurrency(HAS_RECORD_CURRENCY,
                HAS_RECORD_CURRENCY ? (String)row.get('CurrencyIsoCode') : null,UserInfo.getDefaultCurrency())
            || row.Cash_Event__c != null || row.Auto_Planned_Deposit__c == true || row.Commission_Invoice__c != null
            || row.Is_Volume_Discount__c == true || row.FX_Valuation_Basis__c != null || row.Staff_Cash_Recorded__c == true
            || (row.Payment_Currency__c != null && row.Payment_Currency__c != 'USD')
            || row.Payment_HKD_Amount__c != null || row.Payment_FX_Effective_At__c != null
            || row.Bank_Currency__c != null || row.Bank_Native_Amount__c != null || row.Bank_FX_Evidence__c != null
            || row.Invoice_Carrying_USD__c != null
            || row.Settlement_FX_USD__c != null || row.Payment_Operation_Id__c != null
            || row.Payment_Request_Fingerprint__c != null || row.Staff_Cash_Key__c != null || row.Staff_Cash_Sequence__c != null || changed(row,null,VALUATION)
            || (row.Buyer_Invoice__c != null && row.Supplier_Invoice__c != null)
            || (isHeader(row) && (row.Remittance__c != null || row.Buyer_Invoice__c != null || row.Supplier_Invoice__c != null))
            || (!isHeader(row) && row.STEM__c == null)
            || (row.Remittance__c == null && (String.isBlank(row.Bank__c) || String.isBlank(row.Reference__c)))) {
            throw new FcosTradeValuation.InvalidValuationException(
                'Enter the actual bank date, currency and signed amount on a supported Payment or remittance. Bank and reference are required on the bank movement.');
        }
        FcosTradeValuation.cash(row.FX_Native_Currency__c,row.Payment_Native_Amount__c,row.Date__c,null);
    }

    @TestVisible private static Boolean usdAccountingCurrency(Boolean hasRecordCurrency, String recordCurrency, String orgCurrency) {
        return 'USD'.equals(hasRecordCurrency ? recordCurrency : orgCurrency);
    }

    private static Map<Id,Payment__c> readParents(Set<Id> ids) {
        if (ids.isEmpty()) return new Map<Id,Payment__c>();
        return new Map<Id,Payment__c>([
            SELECT Id,RecordTypeId,Account__c,Date__c,Bank__c,FX_Valuation_Basis__c,Staff_Cash_Recorded__c,FX_Native_Currency__c,Payment_Native_Amount__c
            FROM Payment__c WHERE Id IN :ids WITH SYSTEM_MODE FOR UPDATE
        ]);
    }

    private static void validateAllocations(List<Payment__c> rows, Map<Id,Payment__c> parents) {
        if (parents.isEmpty()) return;
        Map<Id,Decimal> allocated = new Map<Id,Decimal>();
        Map<Id,Integer> sequence = new Map<Id,Integer>();
        Set<Id> conflicts = new Set<Id>();
        for (AggregateResult summary : [
            SELECT Remittance__c parent, COUNT(Id) children, COUNT(Staff_Cash_Sequence__c) captured, SUM(Payment_Native_Amount__c) nativeSum, MAX(Staff_Cash_Sequence__c) lastSequence
            FROM Payment__c WHERE Remittance__c IN :parents.keySet() WITH SYSTEM_MODE GROUP BY Remittance__c
        ]) {
            Id parentId = (Id)summary.get('parent');
            Decimal lastSequence = (Decimal)summary.get('lastSequence');
            if (summary.get('children') != summary.get('captured') || lastSequence == null
                || lastSequence.intValue() != (Integer)summary.get('children')) conflicts.add(parentId);
            else {
                allocated.put(parentId,(Decimal)summary.get('nativeSum'));
                sequence.put(parentId,lastSequence.intValue());
            }
        }
        for (Payment__c row : rows) {
            if (row.Remittance__c == null || row.hasErrors()) continue;
            Payment__c parent = parents.get(row.Remittance__c);
            if (!isStaffRecord(parent) || typeName(parent) != typeName(row)+'_Remittance'
                || parent.Account__c != row.Account__c || parent.Date__c != row.Date__c
                || parent.FX_Native_Currency__c != row.FX_Native_Currency__c
                || (row.Payment_Native_Amount__c < 0) != (parent.Payment_Native_Amount__c < 0)
                || conflicts.contains(row.Remittance__c) || (row.Bank__c != null && row.Bank__c != parent.Bank__c)) {
                row.addError('The allocation must match the actual remittance direction, company, date and currency.');
                continue;
            }
            Decimal prior = allocated.containsKey(parent.Id) ? allocated.get(parent.Id) : 0;
            Decimal total = prior + row.Payment_Native_Amount__c;
            if (total.abs() > parent.Payment_Native_Amount__c.abs()) {
                row.addError('This allocation exceeds the remaining actual remittance amount.');
                continue;
            }
            Integer nextSequence = sequence.containsKey(parent.Id) ? sequence.get(parent.Id)+1 : 1;
            if (nextSequence > 200) { row.addError('This remittance has reached the supported allocation limit.'); continue; }
            row.Staff_Cash_Sequence__c = nextSequence;
            allocated.put(parent.Id,total);
            sequence.put(parent.Id,nextSequence);
        }
    }

    private static void validateInvoiceCarrying(List<Payment__c> rows) {
        Set<Id> buyerIds = new Set<Id>(), supplierIds = new Set<Id>();
        for (Payment__c row : rows) {
            if (row.hasErrors()) continue;
            if (row.Buyer_Invoice__c != null) buyerIds.add(row.Buyer_Invoice__c);
            if (row.Supplier_Invoice__c != null) supplierIds.add(row.Supplier_Invoice__c);
        }
        if (!buyerIds.isEmpty()) validateInvoiceSide(rows,buyerIds,false);
        if (!supplierIds.isEmpty()) validateInvoiceSide(rows,supplierIds,true);
    }

    private static void validateInvoiceSide(List<Payment__c> rows, Set<Id> ids, Boolean supplier) {
        String allocationField = supplier ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
        String amountField = supplier ? 'Invoice_Amount__c' : 'Amount__c';
        String partyField = supplier ? 'Supplier__c' : 'STEM__r.Account__c';
        String creditField = supplier ? 'Original_Supplier_Invoice__c' : 'Original_Invoice__c';
        String invoiceObject = supplier ? 'Supplier_Invoice__c' : 'Invoice__c';
        String fileField = supplier ? 'Invoice_File__c' : 'File__c';
        Set<Id> visibleIds = new Map<Id,SObject>(Database.query(
            'SELECT Id FROM '+invoiceObject+' WHERE Id IN :ids WITH USER_MODE'
        )).keySet();
        Map<Id,SObject> invoices = new Map<Id,SObject>(Database.query(
            'SELECT Id,STEM__c,'+partyField+','+creditField+','+amountField+','+fileField
            +',FX_Valuation_Basis__c,FX_Native_Currency__c,Document_Currency__c,Document_Native_Amount__c,Proforma__c'
            +(supplier ? '' : ',Deprecated__c')+' FROM '+invoiceObject+' WHERE Id IN :visibleIds FOR UPDATE', AccessLevel.SYSTEM_MODE
        ));
        Map<Id,Decimal> usedNative = new Map<Id,Decimal>(), usedCarrying = new Map<Id,Decimal>();
        Set<Id> conflicts = new Set<Id>();
        for (AggregateResult a : Database.query(
            'SELECT '+allocationField+' parent,COUNT(Id) total,COUNT(Payment_Native_Amount__c) captured,'
            +'SUM(Payment_Native_Amount__c) nativeSum,SUM(Amount__c) carryingSum FROM Payment__c WHERE '
            +allocationField+' IN :ids GROUP BY '+allocationField, AccessLevel.SYSTEM_MODE
        )) {
            Id parentId = (Id)a.get('parent');
            if (a.get('total') != a.get('captured')) conflicts.add(parentId);
            else { usedNative.put(parentId,(Decimal)a.get('nativeSum')); usedCarrying.put(parentId,(Decimal)a.get('carryingSum')); }
        }
        for (AggregateResult a : Database.query('SELECT '+allocationField+' parent,COUNT(Id) total FROM Trade_Cash_Allocation__c WHERE '
            +allocationField+' IN :ids GROUP BY '+allocationField, AccessLevel.SYSTEM_MODE)) conflicts.add((Id)a.get('parent'));
        for (Payment__c row : rows) {
            Id invoiceId = (Id)row.get(allocationField);
            if (invoiceId == null || row.hasErrors()) continue;
            SObject invoice = invoices.get(invoiceId);
            Id party = invoice == null ? null : (supplier ? (Id)invoice.get(partyField) : (Id)invoice.getSObject('STEM__r')?.get('Account__c'));
            if (invoice == null || row.STEM__c != invoice.get('STEM__c') || row.Account__c != party
                || typeName(row) != (supplier ? 'Payable' : 'Receivable') || invoice.get('Proforma__c') == true
                || (!supplier && invoice.get('Deprecated__c') == true)
                || (FcosTradeValuation.INVOICE_BASIS.equals((String)invoice.get('FX_Valuation_Basis__c')) && String.isBlank((String)invoice.get(fileField)))) {
                row.addError('Choose an issued invoice for the same STEM, company and payment direction.');
                continue;
            }
            Boolean versioned = FcosTradeValuation.INVOICE_BASIS.equals((String)invoice.get('FX_Valuation_Basis__c'));
            if (!versioned) {
                if (invoice.get('Document_Currency__c') == 'HKD' || invoice.get(creditField) != null
                    || row.FX_Native_Currency__c != 'USD' || (row.Amount__c != null && row.Amount__c != row.Payment_Native_Amount__c))
                    row.addError('For a legacy USD invoice the cash and carrying amount must match. Foreign allocations require an invoice with confirmed native carrying evidence.');
                continue;
            }
            Decimal faceNative = (Decimal)invoice.get('Document_Native_Amount__c');
            Decimal faceUsd = (Decimal)invoice.get(amountField);
            Decimal nativeBefore = usedNative.containsKey(invoiceId) ? usedNative.get(invoiceId) : 0;
            Decimal usdBefore = usedCarrying.containsKey(invoiceId) ? usedCarrying.get(invoiceId) : 0;
            Decimal nativeAfter = nativeBefore + row.Payment_Native_Amount__c;
            if (invoice.get(creditField) != null || faceNative == null || faceNative <= 0 || faceUsd == null || faceUsd < 0
                || row.FX_Native_Currency__c != invoice.get('FX_Native_Currency__c') || row.Payment_Native_Amount__c <= 0
                || nativeAfter > faceNative || conflicts.contains(invoiceId)) {
                row.addError('Reconcile prior settlement evidence before allocating this invoice. Retain the governed refund workflow for credits.');
                continue;
            }
            Decimal carryingAfter = (faceUsd * nativeAfter).divide(faceNative,2,RoundingMode.HALF_UP);
            Decimal carrying = carryingAfter - usdBefore;
            if (carrying < 0 || (row.Amount__c != null && row.Amount__c != carrying)) {
                row.addError('The entered USD amount differs from the issued invoice carrying value for this allocation.');
                continue;
            }
            row.Amount__c = carrying;
            usedNative.put(invoiceId,nativeAfter);
            usedCarrying.put(invoiceId,carryingAfter);
        }
    }

    private static void preventExistingCashDuplicates(List<Payment__c> rows) {
        Set<Id> parties = new Set<Id>();
        Set<Date> dates = new Set<Date>();
        for (Payment__c row : rows) {
            if (row.hasErrors() || row.Remittance__c != null) continue;
            parties.add(row.Account__c);
            dates.add(row.Date__c);
        }
        if (parties.isEmpty()) return;
        Map<String,List<Trade_Cash_Event__c>> byMovement = new Map<String,List<Trade_Cash_Event__c>>();
        for (Trade_Cash_Event__c e : [
            SELECT Party__c,STEM__c,Payment_Date__c,Direction__c,Bank__c,Reference__c,Kind__c,Currency__c,
                Cash_Native_Amount__c,Cash_HKD_Amount__c,Cash_USD_Amount__c
            FROM Trade_Cash_Event__c WHERE Party__c IN :parties AND Payment_Date__c IN :dates WITH SYSTEM_MODE
        ]) {
            String key = e.Party__c+':'+e.Payment_Date__c+':'+e.Direction__c;
            if (!byMovement.containsKey(key)) byMovement.put(key,new List<Trade_Cash_Event__c>());
            byMovement.get(key).add(e);
        }
        for (Payment__c row : rows) {
            if (row.hasErrors() || row.Remittance__c != null) continue;
            String direction = typeName(row).startsWith('Payable') ? 'Buy' : 'Sell';
            List<Trade_Cash_Event__c> prior = byMovement.get(row.Account__c+':'+row.Date__c+':'+direction);
            if (prior == null) continue;
            for (Trade_Cash_Event__c e : prior) {
                Decimal amount = e.Cash_Native_Amount__c == null
                    ? (e.Currency__c == 'HKD' ? e.Cash_HKD_Amount__c : e.Cash_USD_Amount__c) : e.Cash_Native_Amount__c;
                if ((e.Kind__c == 'Refund') == (row.Payment_Native_Amount__c < 0)
                    && ((!String.isBlank(e.Reference__c) && e.Reference__c == row.Reference__c)
                        || (e.Currency__c == row.FX_Native_Currency__c && amount == row.Payment_Native_Amount__c.abs()
                            && (e.STEM__c == row.STEM__c || e.Bank__c == row.Bank__c)))) {
                    row.addError('Existing Native Cash may already represent this bank movement. Reconcile that evidence before entering another payment.');
                    break;
                }
            }
        }
    }

    public static void enqueuePending(List<Payment__c> payments) {
        if (ContextManager.avoidPaymentFiring) return;
        Set<Id> ids = new Set<Id>();
        for (Payment__c row : payments) {
            if (isStaffRecord(row) && row.Remittance__c == null && row.Payment_Date_USD__c == null
                && !rollupAuthorized(row)) ids.add(row.Id);
        }
        if (!ids.isEmpty() && enabled() && FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement')
            && Limits.getQueueableJobs() < Limits.getLimitQueueableJobs()) System.enqueueJob(new RateJob(ids));
    }

    private class RateJob implements Queueable, Database.AllowsCallouts {
        private Set<Id> ids;
        private RateJob(Set<Id> ids) { this.ids = ids; }
        public void execute(QueueableContext context) { valuePending(ids); }
    }

    public static void valuePending(Set<Id> ids) {
        if (!enabled() || !FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement') || ids == null || ids.isEmpty()) return;
        String basis = FcosTradeValuation.CASH_BASIS;
        List<Payment__c> pending = [
            SELECT Id,Date__c,FX_Native_Currency__c,Payment_Native_Amount__c FROM Payment__c
            WHERE Id IN :ids AND Remittance__c = null AND Cash_Event__c = null AND FX_Native_Currency__c IN ('EUR','HKD')
            AND Staff_Cash_Recorded__c = true AND FX_Valuation_Basis__c = :basis AND Payment_Date_USD__c = null
            WITH SYSTEM_MODE ORDER BY Id
        ];
        Map<String,FcosTradeValuation.ApprovedRate> rates = new Map<String,FcosTradeValuation.ApprovedRate>();
        Map<Id,FcosTradeValuation.Result> snapshot = new Map<Id,FcosTradeValuation.Result>();
        Set<Id> next = new Set<Id>();
        for (Payment__c row : pending) {
            String key = row.FX_Native_Currency__c+':'+row.Date__c;
            if (!rates.containsKey(key)) {
                // Keep a bounded worst-case callout budget. The next job sees only unattempted IDs.
                if (rates.size() == 7) { next.add(row.Id); continue; }
                FcosTradeValuation.ApprovedRate approval;
                try { approval = FcosCompanyFxRateService.forStaffPaymentDate(row.FX_Native_Currency__c,row.Date__c); }
                catch (FcosCompanyFxRateService.FxException unavailable) { approval = null; }
                rates.put(key,approval);
            }
            if (rates.get(key) == null) continue;
            try {
                snapshot.put(row.Id,FcosTradeValuation.cash(row.FX_Native_Currency__c,row.Payment_Native_Amount__c,row.Date__c,rates.get(key)));
            } catch (FcosTradeValuation.InvalidValuationException invalid) {
                // Keep this payment pending so a bad or out-of-range valuation cannot be published.
            }
        }
        writeSnapshots(snapshot);
        if (!next.isEmpty() && Limits.getQueueableJobs() < Limits.getLimitQueueableJobs()) System.enqueueJob(new RateJob(next));
    }

    private static void writeSnapshots(Map<Id,FcosTradeValuation.Result> snapshot) {
        if (snapshot.isEmpty()) return;
        List<Payment__c> updates = new List<Payment__c>();
        for (Payment__c row : [
            SELECT Id,Date__c,FX_Native_Currency__c,Payment_Native_Amount__c,FX_Valuation_Basis__c,Staff_Cash_Recorded__c,Remittance__c,Payment_Date_USD__c
            FROM Payment__c WHERE Id IN :snapshot.keySet() WITH SYSTEM_MODE FOR UPDATE
        ]) {
            FcosTradeValuation.Result value = snapshot.get(row.Id);
            if (!isStaffRecord(row) || row.Remittance__c != null || row.Payment_Date_USD__c != null
                || row.Date__c != value.businessDate || row.Payment_Native_Amount__c != value.nativeAmount
                || row.FX_Native_Currency__c != value.currencyCode) continue;
            FcosTradeValuation.ApprovedRate rate = value.approvedRate;
            updates.add(new Payment__c(Id=row.Id,Payment_Date_USD__c=value.accountingUsd,Payment_FX_Rate__c=rate.rate,
                Payment_FX_Revision__c=rate.rateId,Payment_FX_Effective_From__c=rate.effectiveFrom,Payment_FX_Effective_To__c=rate.effectiveTo));
        }
        Boolean priorAvoid = ContextManager.avoidPaymentFiring;
        ContextManager.avoidPaymentFiring = true;
        try {
            for (Payment__c row : updates) completing.add(row.Id);
            if (!updates.isEmpty()) Database.update(updates,true,AccessLevel.SYSTEM_MODE);
        } finally {
            for (Payment__c row : updates) completing.remove(row.Id);
            ContextManager.avoidPaymentFiring = priorAvoid;
        }
    }
}
