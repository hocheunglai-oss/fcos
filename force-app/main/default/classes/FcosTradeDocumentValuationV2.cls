/** Internal review and snapshot for a new invoice on an already-confirmed v2 trading side. */
public with sharing class FcosTradeDocumentValuationV2 {
    public static final String GO_ACTION = 'finalize-invoice-v2';
    private static final String PROFORMA_ACTION = 'record-buyer-proforma-v2';
    private static final String BASIS = FcosTradeValuation.INVOICE_BASIS;
    private static final Set<String> NATIVE_VALUES = new Set<String>{'USD', 'EUR', 'HKD'};
    private static final List<String> V2_FIELDS = new List<String>{
        'FX_Valuation_Basis__c', 'FX_Native_Currency__c', 'FX_Valuation_Date__c', 'Document_Native_Amount__c'
    };
    private static final List<String> IMMUTABLE_FIELDS = new List<String>{
        'STEM__c', 'Supplier__c', 'Account__c', 'Name', 'RecordTypeId', 'CurrencyIsoCode', 'Amount__c', 'Invoice_Amount__c',
        'Invoice_Date__c', 'Invoice_Due_Date__c', 'Delivery_Date__c', 'Supplier_Delivery_Date__c', 'Payment_Term__c',
        'Proforma__c', 'Deprecated__c', 'Original_Invoice__c', 'Original_Supplier_Invoice__c', 'Credit_Reason__c',
        'Reissue_Of_Invoice__c', 'Reissue_Of_Supplier_Invoice__c', 'Reissue_Released_At__c', 'Reissue_Released_By__c',
        'Final_Of_Proforma__c', 'Document_Currency__c', 'Document_HKD_Amount__c', 'Document_FX_Rate__c',
        'Document_FX_Revision__c', 'Document_FX_Confirmed_At__c', 'Document_FX_Side__c', 'Document_FX_Fingerprint__c',
        'Legacy_USD_Charge_Proof__c', 'Document_Presentation_JSON__c', 'Document_Operation_Id__c', 'Document_Request_Fingerprint__c',
        'Bank_Details__c', 'FCBS_Reference__c', 'Refcode_Index__c', 'Partial_CIA__c', 'Partial_Amount__c',
        'Partial_Invoice_Due_Date__c', 'Deposit_Requested_HKD__c', 'Deposit_Requested_USD__c', 'Deposit_Due_Date__c'
    };
    private static Set<String> authorizedNewSnapshots = new Set<String>();
    private static Map<String,Review> preparedFinalizations = new Map<String,Review>();

    public class InvoiceValuationException extends Exception {}

    public class Review {
        public String action;
        public Id stemId;
        public Id counterpartyId;
        public Id sideId;
        public String direction;
        public String nativeCurrency;
        public Date invoiceDate;
        public Decimal nativeTotal;
        public Decimal lockedUsdTotal;
        public Boolean requiresSettlementEvidence;
        public Boolean legacyUsdSettlement = false;
        public FcosTradeValuation.ApprovedRate approvedRate;
        public List<FcosTradeDocumentService.Line> lines;
        public String fingerprint;
    }

    @TestVisible private class Scope {
        public Id stemId;
        public Id partyId;
        public String direction;
        public Trade_Currency_Side__c marker;
        public Boolean legacyUsd = false;
        public Boolean proforma = false;
        public List<FcosTradeDocumentService.Line> lines = new List<FcosTradeDocumentService.Line>();
        public Map<Id,STEM_Extra_Cost__c> independentCharges = new Map<Id,STEM_Extra_Cost__c>();
    }

    public static Review review(Id stemId, String direction, Id supplierId, List<Id> lineIds, Date invoiceDate) {
        return review(stemId, direction, supplierId, lineIds, invoiceDate, false);
    }

    public static Review reviewBuyerProforma(Id stemId, List<Id> lineIds, Date proformaDate) {
        return review(stemId, 'Sell', null, lineIds, proformaDate, true);
    }

    public static Boolean buyerProformaSelectionAvailable(Id stemId, List<Id> lineIds, Boolean requireUnissued, Boolean lockScope) {
        if (lineIds == null || lineIds.isEmpty() || lineIds.contains(null)
            || lineIds.size() != new Set<Id>(lineIds).size()) return false;
        // Dynamic SOQL returns a list typed to the queried object at runtime.
        List<SObject> visible = new List<SObject>();
        visible.addAll(readLines(stemId, null, 'Sell', lineIds, true, lockScope));
        visible.addAll(readLines(stemId, null, 'Sell', lineIds, false, lockScope));
        if (visible.size() != lineIds.size()) return false;
        if (requireUnissued) {
            for (SObject line : visible) {
                if (line.get('Buyer_Invoice__c') != null || line.get('Reissue_Of_Buyer_Invoice__c') != null
                    || line.get('Issued__c') != false) return false;
            }
        }
        return true;
    }

    private static Review review(Id stemId, String direction, Id supplierId, List<Id> lineIds, Date invoiceDate, Boolean proforma) {
        requireEnabled();
        requireRequest(stemId, direction, supplierId, lineIds, invoiceDate);
        Scope source = readScope(stemId, direction, supplierId, lineIds, false, proforma);
        FcosTradeValuation.ApprovedRate settlementRate = fetchApproval(source, invoiceDate);
        return project(source, invoiceDate, settlementRate, fetchChargeRates(source, invoiceDate));
    }

    /**
     * Call before any caller DML or FOR UPDATE. After obtaining the current approved rate
     * this method locks and rechecks the source and retains a proof for this transaction.
     */
    public static void prepareFinalization(Id stemId, String direction, Id supplierId,
        List<Id> lineIds, Date invoiceDate, String reviewedAction, String reviewedFingerprint) {
        if (!GO_ACTION.equals(reviewedAction)) {
            throw new InvoiceValuationException('Review the exact invoice before confirming finalization.');
        }
        prepare(stemId, direction, supplierId, lineIds, invoiceDate, reviewedFingerprint, false);
    }

    public static void prepareBuyerProforma(Id stemId, List<Id> lineIds, Date proformaDate, String reviewedFingerprint) {
        prepare(stemId, 'Sell', null, lineIds, proformaDate, reviewedFingerprint, true);
    }

    private static void prepare(Id stemId, String direction, Id supplierId, List<Id> lineIds, Date invoiceDate,
        String reviewedFingerprint, Boolean proforma) {
        requireEnabled();
        requireRequest(stemId, direction, supplierId, lineIds, invoiceDate);
        if (String.isBlank(reviewedFingerprint)) {
            throw new InvoiceValuationException('Review the exact invoice before confirming finalization.');
        }
        if (Limits.getDmlStatements() != 0) {
            throw new InvoiceValuationException('Verify the approved invoice rate before starting document writes.');
        }
        Scope observed = readScope(stemId, direction, supplierId, lineIds, false, proforma);
        FcosTradeValuation.ApprovedRate approval = fetchApproval(observed, invoiceDate);
        Map<String,FcosTradeValuation.ApprovedRate> chargeRates = fetchChargeRates(observed, invoiceDate);
        requireReviewed(project(observed, invoiceDate, approval, chargeRates), reviewedFingerprint);

        Scope locked = readScope(stemId, direction, supplierId, lineIds, true, proforma);
        if (locked.legacyUsd != observed.legacyUsd) {
            throw new InvoiceValuationException('The confirmed invoice settlement scope changed.');
        }
        Review accepted = project(locked, invoiceDate, approval, chargeRates);
        requireReviewed(accepted, reviewedFingerprint);
        preparedFinalizations.put(preparedKey(accepted.fingerprint), accepted);
    }

    /** The caller retains its own readiness checks and owns atomic document and line persistence. */
    public static Review stagePreparedInvoice(SObject invoice, String reviewedFingerprint) {
        return stagePreparedInvoice(invoice, reviewedFingerprint, null);
    }

    public static Review stagePreparedInvoice(SObject invoice, String reviewedFingerprint, Id linkedProformaId) {
        requireEnabled();
        String key = preparedKey(reviewedFingerprint);
        Review accepted = preparedFinalizations.get(key);
        if (accepted == null) throw new InvoiceValuationException('The approved invoice was not prepared in this transaction.');
        stageSnapshot(invoice, accepted, linkedProformaId);
        preparedFinalizations.remove(key);
        return accepted;
    }

    private static String preparedKey(String fingerprint) {
        return UserInfo.getUserId() + ':' + fingerprint;
    }

    private static void requireEnabled() {
        if (!FcosTradeCurrencyService.v2EntryAllowed()) {
            throw new InvoiceValuationException('Invoice valuation requires v2 valuation and entry enablement with Trading FX Entry access.');
        }
    }

    private static void requireRequest(Id stemId, String direction, Id supplierId, List<Id> lineIds, Date invoiceDate) {
        if (stemId == null || stemId.getSObjectType() != STEM__c.SObjectType || invoiceDate == null
            || (!'Sell'.equals(direction) && !'Buy'.equals(direction))
            || ('Buy'.equals(direction) ? supplierId == null || supplierId.getSObjectType() != Account.SObjectType : supplierId != null)
            || lineIds == null || lineIds.isEmpty() || new Set<Id>(lineIds).size() != lineIds.size()) {
            throw new InvoiceValuationException('Choose one exact trading side, unique lines, and the actual Hong Kong invoice date.');
        }
        for (Id lineId : lineIds) {
            if (lineId == null || (lineId.getSObjectType() != STEM_Line_Item__c.SObjectType
                && lineId.getSObjectType() != STEM_Extra_Cost__c.SObjectType)) {
                throw new InvoiceValuationException('Every selected item must be an eligible invoice source line.');
            }
        }
    }

    public static Boolean supplierUsesInvoiceDateRates(Id stemId, Id supplierId, List<Id> lineIds) {
        return usesInvoiceDateRates(stemId, 'Buy', supplierId, lineIds);
    }

    public static Boolean buyerUsesInvoiceDateRates(Id stemId, List<Id> lineIds) {
        return usesInvoiceDateRates(stemId, 'Sell', null, lineIds);
    }

    private static Boolean usesInvoiceDateRates(Id stemId, String direction, Id supplierId, List<Id> lineIds) {
        requireRequest(stemId, direction, supplierId, lineIds, Date.today());
        List<STEM__c> visible = [SELECT Id FROM STEM__c WHERE Id = :stemId WITH USER_MODE];
        if (visible.size() != 1) throw new InvoiceValuationException('The selected STEM is unavailable.');
        // SOQL lists retain their concrete object type. Combine fuel and charge rows in a generic list.
        List<SObject> rows = new List<SObject>();
        rows.addAll(readLines(stemId, supplierId, direction, lineIds, true, false));
        rows.addAll(readLines(stemId, supplierId, direction, lineIds, false, false));
        if (rows.size() != lineIds.size()) throw new InvoiceValuationException('Every selected item must belong to the invoice side.');
        for (SObject row : rows) {
            if (FcosTradeCurrencyGuard.hasV2NativePrices(row, direction) || hasIndependentCharge(row, direction)) return true;
        }
        return false;
    }

    private static Scope readScope(Id stemId, String direction, Id supplierId, List<Id> lineIds, Boolean lockScope, Boolean proforma) {
        List<STEM__c> visible = [SELECT Id FROM STEM__c WHERE Id = :stemId WITH USER_MODE];
        if (visible.size() != 1) throw new InvoiceValuationException('The selected STEM is unavailable.');
        // This with-sharing class reads the internal terms only for the already visible STEM.
        List<SObject> parents = Database.query(
            'SELECT Id, Account__c, Port__c, Partial_CIA__c FROM STEM__c WHERE Id = :stemId' + (lockScope ? ' FOR UPDATE' : ''),
            AccessLevel.SYSTEM_MODE
        );
        if (parents.size() != 1) throw new InvoiceValuationException('The selected STEM is unavailable.');
        STEM__c stem = (STEM__c)parents[0];
        Boolean buy = 'Buy'.equals(direction);
        Id partyId = buy ? supplierId : stem.Account__c;
        if (partyId == null || stem.Port__c == null || (!buy && !proforma && stem.Partial_CIA__c == true)) {
            throw new InvoiceValuationException('A single invoice counterparty, port and eligible cash terms are required.');
        }
        List<SObject> rows = new List<SObject>();
        rows.addAll(readLines(stemId, partyId, direction, lineIds, true, lockScope));
        rows.addAll(readLines(stemId, partyId, direction, lineIds, false, lockScope));
        if (rows.size() != lineIds.size()) throw new InvoiceValuationException('Every selected item must belong to the same invoice side.');
        String prefix = direction + '_';
        Id markerId;
        Boolean independentSelection = false;
        for (SObject row : rows) {
            if (hasIndependentCharge(row, direction)) independentSelection = true;
            else if (markerId == null) markerId = (Id)row.get(prefix + 'FX_Side__c');
        }
        String key = 'STEM:' + stemId + ':' + stem.Port__c + ':' + direction + ':' + partyId;
        Trade_Currency_Side__c marker = new ScopedMarkerReader().readMarker(markerId, key, lockScope);
        Boolean legacyUsd = false;
        if (marker == null && markerId == null && (independentSelection || proforma)) {
            Trade_Currency_Side__c canonical = FcosTradeEvidenceStore.lineageTargets(new Set<String>{key}).get(key);
            if (canonical != null) marker = new ScopedMarkerReader().readMarker(canonical.Id, key, lockScope);
            if (marker == null) {
                // An invoice can retain the established USD settlement without creating a trade-side marker.
                marker = new Trade_Currency_Side__c(
                    FX_Native_Currency__c='USD', Port__c=stem.Port__c, Party__c=partyId, Direction__c=direction);
                legacyUsd = true;
            }
        }
        if (!legacyUsd) verifyMarker(marker, stem, partyId, direction);
        if (!proforma && marker.FX_Native_Currency__c != 'USD') {
            FcosTradeDocumentService.requireReconciledPrepayments(stemId, direction, partyId);
        }

        Scope scope = new Scope();
        scope.stemId = stemId;
        scope.partyId = partyId;
        scope.direction = direction;
        scope.marker = marker;
        scope.legacyUsd = legacyUsd;
        scope.proforma = proforma;
        for (SObject row : rows) {
            Boolean independent = hasIndependentCharge(row, direction);
            if (independent) scope.independentCharges.put(row.Id, (STEM_Extra_Cost__c)row);
            scope.lines.add(reviewLine(row, marker, direction, independent, legacyUsd, proforma));
        }
        return scope;
    }

    /** Privileged evidence is read only using the marker identity derived from sharing-visible rows and the parent key. */
    private without sharing class ScopedMarkerReader {
        public Trade_Currency_Side__c readMarker(Id markerId, String key, Boolean lockMarker) {
            if (markerId == null || markerId.getSObjectType() != Trade_Currency_Side__c.SObjectType) return null;
            List<SObject> records = Database.queryWithBinds(
                'SELECT Id, Scope_Id__c, Scope_Type__c, Currency__c, Party__c, Port__c, Direction__c, Confirmed_At__c, ' +
                'FX_Native_Currency__c, FX_Valuation_Date__c, FX_Rate__c, FX_Revision__c, Version__c, Review_Fingerprint__c ' +
                'FROM Trade_Currency_Side__c WHERE Id = :markerId AND External_Key__c = :canonicalKey' + (lockMarker ? ' FOR UPDATE' : ''),
                new Map<String,Object>{'markerId'=>markerId, 'canonicalKey'=>key}, AccessLevel.SYSTEM_MODE
            );
            return records.size() == 1 ? (Trade_Currency_Side__c)records[0] : null;
        }
    }

    private static void verifyMarker(Trade_Currency_Side__c marker, STEM__c stem, Id partyId, String direction) {
        if (marker == null || marker.Scope_Type__c != 'STEM' || marker.Scope_Id__c != String.valueOf(stem.Id)
            || marker.Party__c != partyId || marker.Port__c != stem.Port__c || marker.Direction__c != direction
            || marker.Currency__c != 'USD' || !NATIVE_VALUES.contains(marker.FX_Native_Currency__c)
            || marker.FX_Valuation_Date__c == null || marker.Confirmed_At__c == null || marker.Version__c == null
            || String.isBlank(marker.Review_Fingerprint__c) || !Pattern.matches('[a-f0-9]{64}', marker.Review_Fingerprint__c)
            || (marker.FX_Native_Currency__c == 'USD' ? marker.FX_Rate__c != null || marker.FX_Revision__c != null
                : marker.FX_Rate__c == null || marker.FX_Rate__c <= 0 || String.isBlank(marker.FX_Revision__c))) {
            throw new InvoiceValuationException('The selected lines do not have a complete confirmed v2 trading side.');
        }
    }

    private static List<SObject> readLines(Id stemId, Id partyId, String direction, List<Id> lineIds, Boolean fuel, Boolean lockRows) {
        Schema.SObjectType expectedType = fuel ? STEM_Line_Item__c.SObjectType : STEM_Extra_Cost__c.SObjectType;
        Set<Id> scopedIds = new Set<Id>();
        for (Id lineId : lineIds) {
            if (lineId.getSObjectType() == expectedType) scopedIds.add(lineId);
        }
        if (scopedIds.isEmpty()) return new List<SObject>();
        String objectName = fuel ? 'STEM_Line_Item__c' : 'STEM_Extra_Cost__c';
        List<SObject> visible = Database.query('SELECT Id FROM ' + objectName + ' WHERE Id IN :scopedIds', AccessLevel.USER_MODE);
        if (visible.size() != scopedIds.size()) {
            throw new InvoiceValuationException('Every selected invoice line must be readable.');
        }

        Boolean buy = 'Buy'.equals(direction);
        String prefix = direction + '_';
        String invoiceField = buy ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
        String lineageField = buy ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Buyer_Invoice__c';
        List<String> fields = new List<String>{
            'Id', 'Quantity__c', 'Quantity_Delivered_Per_BDN__c', 'Unit_of_Measure__c', 'Master_Contract_Source__c', 'Issued__c',
            invoiceField, lineageField, prefix + 'Currency__c', prefix + 'FX_Side__c', prefix + 'FX_Confirmed_At__c',
            prefix + 'FX_Rate__c', prefix + 'FX_Revision__c', prefix + 'Native_Unit_Price__c'
        };
        if (fuel) fields.addAll(new List<String>{
            'Product__r.Name', 'Partial_CIA__c', buy ? 'Total_Cost__c' : 'Total_Price__c'
        });
        else fields.addAll(new List<String>{
            'Product2Id__r.Name', 'Fixed__c', 'Nundination_Type__c', buy ? 'Line_Total_Buy__c' : 'Line_Total__c', prefix + 'Native_Minimum__c', prefix + 'Native_Lumpsum__c', prefix + 'Charge_Pricing__c'
        });
        if (fuel && !buy) fields.addAll(new List<String>{'Sell_USD_Unit_Price_Precise__c','Unit_Sell_At__c'});
        // Visibility was established in user mode. Bind the same IDs to the exact STEM and counterparty.
        return Database.query('SELECT ' + String.join(fields, ',') + ' FROM ' + objectName
            + ' WHERE STEM__c = :stemId AND Cancelled__c = false AND Id IN :scopedIds'
            + (buy ? (fuel ? ' AND Original_Supplier__c = :partyId' : ' AND Supplier__c = :partyId') : '')
            + (lockRows ? ' FOR UPDATE' : ' ORDER BY Id'), AccessLevel.SYSTEM_MODE);
    }

    private static Boolean hasIndependentCharge(SObject row, String direction) {
        return row.getSObjectType() == STEM_Extra_Cost__c.SObjectType
            && row.get(direction + '_Charge_Pricing__c') != null;
    }

    private static FcosTradeDocumentService.Line reviewLine(
        SObject row, Trade_Currency_Side__c marker, String direction, Boolean independent, Boolean legacyUsd, Boolean proforma
    ) {
        Boolean buy = 'Buy'.equals(direction);
        Boolean fuel = row.getSObjectType() == STEM_Line_Item__c.SObjectType;
        String prefix = direction + '_';
        if (row.get(buy ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c') != null
            || row.get(buy ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Buyer_Invoice__c') != null
            || row.get('Master_Contract_Source__c') == true || (buy && fuel && row.get('Partial_CIA__c') == true)
            || (!legacyUsd && row.get(prefix + 'Currency__c') != 'USD')
            || (legacyUsd && row.get(prefix + 'Currency__c') != null && row.get(prefix + 'Currency__c') != 'USD')
            || ((independent || legacyUsd) ? row.get(prefix + 'FX_Side__c') != null
                : row.get(prefix + 'FX_Side__c') != marker.Id || row.get(prefix + 'FX_Confirmed_At__c') != marker.Confirmed_At__c)
            || row.get(prefix + 'FX_Rate__c') != null || row.get(prefix + 'FX_Revision__c') != null) {
            throw new InvoiceValuationException('The selected line is unavailable for a new v2 invoice or no longer matches its confirmed side.');
        }
        FcosTradeDocumentService.Line line = new FcosTradeDocumentService.Line();
        line.id = row.Id;
        SObject product = row.getSObject(fuel ? 'Product__r' : 'Product2Id__r');
        line.name = product == null ? 'Charge' : (String)product.get('Name');
        line.unit = (String)row.get('Unit_of_Measure__c');
        Decimal delivered = (Decimal)row.get('Quantity_Delivered_Per_BDN__c');
        line.quantity = delivered == null || (fuel && delivered == 0) ? (Decimal)row.get('Quantity__c') : delivered;
        if (independent) return line;
        if (legacyUsd) {
            if (FcosTradeCurrencyGuard.hasV2NativePrices(row, direction)
                || row.get(prefix + 'FX_Confirmed_At__c') != null) {
                throw new InvoiceValuationException('A legacy USD line contains conflicting native pricing evidence.');
            }
            line.nativeAmount = (Decimal)row.get(fuel ? (buy ? 'Total_Cost__c' : 'Total_Price__c')
                : (buy ? 'Line_Total_Buy__c' : 'Line_Total__c'));
            if (proforma && !buy && fuel) {
                Decimal precise = (Decimal)row.get('Sell_USD_Unit_Price_Precise__c');
                line.nativeUnitPrice = precise == null ? (Decimal)row.get('Unit_Sell_At__c') : precise;
            }
            line.pricingMode = 'ExistingUSD';
            return line;
        }
        line.nativeUnitPrice = (Decimal)row.get(prefix + 'Native_Unit_Price__c');
        Boolean fixedPrice = !fuel && row.get('Fixed__c') == true;
        if (!fuel) {
            line.nativeMinimum = (Decimal)row.get(prefix + 'Native_Minimum__c');
            line.nativeLumpsum = (Decimal)row.get(prefix + 'Native_Lumpsum__c');
        }
        if (fixedPrice ? line.nativeLumpsum == null
            : line.quantity == null || line.nativeUnitPrice == null || line.nativeUnitPrice < 0) {
            throw new InvoiceValuationException('Complete native pricing evidence is required for every selected invoice line.');
        }
        FcosTradeDocumentService.priceNativeLine(row, line, direction);
        return line;
    }

    private static FcosTradeValuation.ApprovedRate fetchApproval(Scope scope, Date invoiceDate) {
        return scope.marker.FX_Native_Currency__c == 'USD' ? null
            : FcosCompanyFxRateService.forValuationDate(scope.marker.FX_Native_Currency__c, invoiceDate);
    }

    private static Map<String,FcosTradeValuation.ApprovedRate> fetchChargeRates(Scope scope, Date invoiceDate) {
        Map<String,FcosTradeValuation.ApprovedRate> rates = new Map<String,FcosTradeValuation.ApprovedRate>();
        for (STEM_Extra_Cost__c row : scope.independentCharges.values()) {
            String currencyCode = originalChargeCurrency(row, scope.direction);
            if (currencyCode != scope.marker.FX_Native_Currency__c && currencyCode != 'USD' && !rates.containsKey(currencyCode)) {
                rates.put(currencyCode, FcosCompanyFxRateService.forValuationDate(currencyCode, invoiceDate));
            }
        }
        return rates;
    }

    private static String originalChargeCurrency(STEM_Extra_Cost__c row, String direction) {
        String saved = (String)row.get(direction + '_Charge_Pricing__c');
        FcosTradeChargePricing.Review original = (FcosTradeChargePricing.Review)JSON.deserialize(
            saved, FcosTradeChargePricing.Review.class
        );
        if (original == null || String.isBlank(original.currencyCode)) {
            throw new InvoiceValuationException('Original charge currency evidence is missing.');
        }
        return original.currencyCode;
    }

    @TestVisible private static Review project(Scope scope, Date invoiceDate, FcosTradeValuation.ApprovedRate approval) {
        return project(scope, invoiceDate, approval, new Map<String,FcosTradeValuation.ApprovedRate>());
    }

    @TestVisible private static Review project(
        Scope scope, Date invoiceDate, FcosTradeValuation.ApprovedRate approval,
        Map<String,FcosTradeValuation.ApprovedRate> chargeRates
    ) {
        Review result = new Review();
        result.action = scope.proforma ? PROFORMA_ACTION : GO_ACTION;
        result.stemId = scope.stemId;
        result.counterpartyId = scope.partyId;
        result.sideId = scope.marker.Id;
        result.direction = scope.direction;
        result.nativeCurrency = scope.marker.FX_Native_Currency__c;
        result.invoiceDate = invoiceDate;
        result.requiresSettlementEvidence = false;
        result.legacyUsdSettlement = scope.legacyUsd && !scope.proforma;
        if (result.nativeCurrency == 'USD' && approval != null) {
            throw new InvoiceValuationException('A USD invoice cannot inherit a foreign exchange rate.');
        }
        result.approvedRate = approval;
        Map<Id,FcosTradeDocumentService.Line> byId = new Map<Id,FcosTradeDocumentService.Line>();
        for (FcosTradeDocumentService.Line line : scope.lines) byId.put(line.id, line);
        if (byId.isEmpty() || byId.size() != scope.lines.size()) {
            throw new InvoiceValuationException('The exact selected native invoice lines are required.');
        }
        List<Id> ordered = new List<Id>(byId.keySet());
        ordered.sort();
        result.lines = new List<FcosTradeDocumentService.Line>();
        Decimal native = 0;
        Boolean chargePending = false;
        List<Object> evidence = new List<Object>{
            BASIS, result.action, UserInfo.getUserId(), scope.stemId, scope.partyId, scope.direction, scope.marker.Id,
            scope.marker.Port__c, scope.marker.Version__c, scope.marker.Review_Fingerprint__c, scope.marker.Confirmed_At__c,
            scope.marker.FX_Valuation_Date__c, scope.marker.FX_Rate__c, scope.marker.FX_Revision__c, result.nativeCurrency, invoiceDate,
            approval == null ? null : new List<Object>{approval.pair, approval.rateId, approval.rate, approval.effectiveFrom, approval.effectiveTo}
        };
        if (scope.legacyUsd) evidence.add(scope.proforma ? 'legacy-usd-proforma' : 'legacy-usd-charge-invoice');
        for (Id lineId : ordered) {
            FcosTradeDocumentService.Line line = byId.get(lineId);
            STEM_Extra_Cost__c charge = scope.independentCharges.get(lineId);
            if (charge != null) {
                String original = originalChargeCurrency(charge, scope.direction);
                FcosTradeChargeInvoiceFx.Result conversion = FcosTradeChargeInvoiceFx.fromCharge(
                    charge, scope.direction, invoiceDate, result.nativeCurrency, chargeRates.get(original), approval
                );
                line.originalChargeCurrency = conversion.sourceCurrency;
                line.originalChargeAmount = conversion.sourceAmount;
                line.chargeInvoiceRate = conversion.sourceRate == null ? null : conversion.sourceRate.rate;
                line.chargeInvoiceRateId = conversion.sourceRate == null ? null : conversion.sourceRate.rateId;
                line.chargeRatePending = conversion.pending;
                line.nativeAmount = conversion.settlementAmount;
                line.pricingMode = 'ConvertedCharge';
                line.chargeConversionEvidence = JSON.serialize(conversion);
                evidence.add(new List<Object>{line.id, line.originalChargeCurrency, line.originalChargeAmount,
                    line.chargeConversionEvidence, charge.get(scope.direction + '_Charge_Pricing__c')});
                chargePending = chargePending || conversion.pending;
            } else if (line.id == null || line.nativeAmount == null) {
                throw new InvoiceValuationException('The native line amount is required.');
            }
            if (line.nativeAmount != null) native += line.nativeAmount;
            result.lines.add(line);
            evidence.add(new List<Object>{line.id, line.name, line.unit, line.quantity, line.nativeUnitPrice,
                line.nativeMinimum, line.nativeLumpsum, line.pricingMode, line.nativeAmount});
        }
        result.nativeTotal = chargePending ? null : native.setScale(2, RoundingMode.HALF_UP);
        if (!chargePending && (result.nativeTotal <= 0 || result.nativeTotal > 999999999999.99)) {
            throw new InvoiceValuationException('A new invoice requires a positive native total within supported precision.');
        }
        if (!chargePending && (result.nativeCurrency == 'USD' || approval != null)) {
            result.lockedUsdTotal = FcosTradeValuation.invoice(result.nativeCurrency, result.nativeTotal, invoiceDate, approval).accountingUsd;
        }
        evidence.add(result.nativeTotal);
        evidence.add(result.lockedUsdTotal);
        result.fingerprint = digest(evidence);
        return result;
    }

    @TestVisible private static void requireReviewed(Review result, String reviewedFingerprint) {
        if (result.lockedUsdTotal == null) {
            throw new InvoiceValuationException('No approved exchange rate covers the actual invoice date. The invoice remains a draft.');
        }
        if (!result.fingerprint.equals(reviewedFingerprint)) {
            throw new InvoiceValuationException('The approved rate or reviewed invoice evidence changed. Review the current invoice again.');
        }
    }

    private static void requireFreshDocument(SObject invoice, Id stemId, String direction, Id supplierId, Date invoiceDate) {
        Boolean buy = 'Buy'.equals(direction);
        if (invoice == null || invoice.Id != null
            || invoice.getSObjectType() != (buy ? Supplier_Invoice__c.SObjectType : Invoice__c.SObjectType)
            || invoice.get('STEM__c') != stemId || invoice.get('Invoice_Date__c') != invoiceDate
            || (buy && invoice.get('Supplier__c') != supplierId) || invoice.get('Proforma__c') == true
            || (buy && invoice.get('Partial_CIA__c') == true) || (!buy && invoice.get('Deprecated__c') == true)
            || invoice.get(buy ? 'Original_Supplier_Invoice__c' : 'Original_Invoice__c') != null
            || invoice.get(buy ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Invoice__c') != null
            || invoice.get('Final_Of_Proforma__c') != null || hasEvidence(invoice)) {
            throw new InvoiceValuationException('The new invoice identity or actual invoice date differs from the reviewed selection.');
        }
    }

    private static void assertBuyerAccount(SObject invoice, Review review) {
        Object assignedBuyer = invoice.getPopulatedFieldsAsMap().get('Account__c');
        if ('Sell'.equals(review.direction) && assignedBuyer != null && assignedBuyer != review.counterpartyId) {
            throw new InvoiceValuationException('The invoice buyer differs from the reviewed STEM account.');
        }
    }

    @TestVisible private static void stageSnapshot(SObject invoice, Review accepted) {
        stageSnapshot(invoice, accepted, null);
    }

    private static void stageSnapshot(SObject invoice, Review accepted, Id linkedProformaId) {
        requireFreshDocument(invoice, accepted.stemId, accepted.direction,
            accepted.direction == 'Buy' ? accepted.counterpartyId : null, accepted.invoiceDate);
        assertBuyerAccount(invoice, accepted);
        requireReviewed(accepted, accepted.fingerprint);
        Boolean proforma = PROFORMA_ACTION.equals(accepted.action);
        if (linkedProformaId != null && (proforma || accepted.direction != 'Sell'
            || linkedProformaId.getSObjectType() != Invoice__c.SObjectType)) {
            throw new InvoiceValuationException('The final buyer invoice requires an eligible proforma link.');
        }
        invoice.put('Proforma__c', proforma);
        if (linkedProformaId != null) invoice.put('Final_Of_Proforma__c', linkedProformaId);
        if (accepted.direction == 'Sell') invoice.put('Deprecated__c', false);
        FcosTradeCurrencyService.setUsdPrincipal(invoice);
        invoice.put('Document_Currency__c', 'USD');
        invoice.put('Document_HKD_Amount__c', null);
        if (accepted.legacyUsdSettlement) {
            if (accepted.sideId != null || accepted.nativeCurrency != 'USD' || accepted.approvedRate != null
                || accepted.nativeTotal != accepted.lockedUsdTotal) {
                throw new InvoiceValuationException('The reviewed charge invoice must retain ordinary USD settlement.');
            }
            invoice.put('Legacy_USD_Charge_Proof__c', accepted.fingerprint);
        } else {
            invoice.put('FX_Valuation_Basis__c', BASIS);
            invoice.put('FX_Native_Currency__c', accepted.nativeCurrency);
            invoice.put('FX_Valuation_Date__c', accepted.invoiceDate);
            invoice.put('Document_Native_Amount__c', accepted.nativeTotal);
        }
        invoice.put(accepted.direction == 'Buy' ? 'Invoice_Amount__c' : 'Amount__c', accepted.lockedUsdTotal);
        invoice.put('Document_FX_Rate__c', accepted.approvedRate == null ? null : accepted.approvedRate.rate);
        invoice.put('Document_FX_Revision__c', accepted.approvedRate == null ? null : accepted.approvedRate.rateId);
        // Salesforce presents persisted DateTime fields to the trigger at whole-second precision.
        invoice.put('Document_FX_Confirmed_At__c', Datetime.valueOfGmt(System.now().formatGmt('yyyy-MM-dd HH:mm:ss')));
        invoice.put('Document_FX_Side__c', accepted.sideId);
        invoice.put('Document_FX_Fingerprint__c', accepted.fingerprint);
        authorizedNewSnapshots.add(snapshotDigest(invoice, true));
    }

    public static Boolean hasEvidence(SObject document) {
        if (document == null || (document.getSObjectType() != Invoice__c.SObjectType
            && document.getSObjectType() != Supplier_Invoice__c.SObjectType)) return false;
        Map<String,Object> values = document.getPopulatedFieldsAsMap();
        for (String field : V2_FIELDS) if (values.get(field) != null) return true;
        return values.get('Legacy_USD_Charge_Proof__c') != null;
    }

    // Callers select the proof and fingerprint on the persisted or transaction-admitted header.
    public static Boolean hasPostedLegacyUsdChargeProof(SObject document) {
        Map<String,Object> fields = document.getPopulatedFieldsAsMap();
        String proof = (String)fields.get('Legacy_USD_Charge_Proof__c');
        return proof != null && Pattern.matches('[a-f0-9]{64}', proof)
            && proof.equals((String)fields.get('Document_FX_Fingerprint__c'));
    }

    public static void guardSnapshot(SObject row, SObject oldRow, Boolean deleting) {
        if (deleting) {
            row.addError('Retain the posted invoice valuation and use the governed amendment workflow.');
            return;
        }
        if (oldRow == null && authorizedNewSnapshots.remove(snapshotDigest(row, true))) return;
        if (oldRow != null && hasEvidence(oldRow) && snapshotDigest(row, false) == snapshotDigest(oldRow, false)) {
            String fileField = row.getSObjectType() == Invoice__c.SObjectType ? 'File__c' : 'Invoice_File__c';
            Object previousFile = oldRow.getPopulatedFieldsAsMap().get(fileField);
            Object nextFile = row.getPopulatedFieldsAsMap().get(fileField);
            if (previousFile == nextFile) return;
            if (previousFile == null) {
                if (row.getSObjectType() == Supplier_Invoice__c.SObjectType) {
                    if (!hasPostedLegacyUsdChargeProof(oldRow) || FcosSupplierInvoiceValuationV2.consumesLegacyFileApproval(
                        row.Id, (String)nextFile)) return;
                } else if (FcosBuyerInvoicePdfV2.authorizesFileOnlyChange((Invoice__c)row, (Invoice__c)oldRow)) return;
            }
        }
        row.addError('The invoice-date valuation must come from the reviewed workflow and is immutable.');
    }

    @TestVisible private static String snapshotDigest(SObject row, Boolean inserting) {
        Map<String,Object> data = row.getPopulatedFieldsAsMap();
        List<Object> fields = new List<Object>{row.getSObjectType().getDescribe().getName(), UserInfo.getUserId()};
        for (String field : V2_FIELDS) fields.add(canonicalFieldValue(data.get(field)));
        Boolean supplierDueDateIsCalculated = inserting && row.getSObjectType() == Supplier_Invoice__c.SObjectType
            && Supplier_Invoice__c.Invoice_Due_Date__c.getDescribe().isCalculated();
        for (String field : IMMUTABLE_FIELDS) {
            // The supplier due formula is populated before the insert trigger. Its inputs stay bound.
            if (supplierDueDateIsCalculated && field == 'Invoice_Due_Date__c') continue;
            fields.add(canonicalFieldValue(data.get(field)));
        }
        return digest(fields);
    }

    private static Object canonicalFieldValue(Object value) {
        if (!(value instanceof Decimal)) return value;
        // A DML trigger can pad decimals to the field scale. Preserve every significant digit in the proof.
        String exact = String.valueOf((Decimal)value);
        return exact.contains('.') ? exact.replaceAll('0+$', '').replaceAll('[.]$', '') : exact;
    }

    private static String digest(List<Object> evidence) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(evidence))));
    }
}
