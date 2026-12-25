/** Internal review for cash-date valuation. The native ledger remains the source of bank settlement. */
public with sharing class FcosTradeCashValuationV2 {
    public class CashValuationException extends Exception {}

    public class Capture {
        private Id anchorId;
        private Id actorId;
        private String scopeKey;
        private Decimal sideVersion;
        private String sideFingerprint;
        public Id stemId { get; private set; }
        public Id sideId { get; private set; }
        public Id partyId { get; private set; }
        public String direction { get; private set; }
        public String bankName { get; private set; }
        public String bankEvidence { get; private set; }
        public FcosTradeValuation.Result valuation { get; private set; }
        public String fingerprint { get; private set; }
    }

    public class Completion {
        public Id cashEventId { get; private set; }
        public String originalFingerprint { get; private set; }
        public FcosTradeValuation.Result valuation { get; private set; }
        public String fingerprint { get; private set; }
    }

    /** Bank evidence identity, availability, and duplicate use still belong to the managed ledger writer. */
    public static Capture prepareCapture(
        Id anchorId, String direction, Date paymentDate, Decimal nativeAmount,
        String bankName, String bankCurrencyCode, Decimal bankNativeAmount, String bankEvidence
    ) {
        FcosTradeCashService.requireV2Access();
        if (anchorId == null || (anchorId.getSObjectType() != STEM_Line_Item__c.SObjectType
            && anchorId.getSObjectType() != STEM_Extra_Cost__c.SObjectType) || !validDirection(direction)) {
            throw new CashValuationException('Choose an exact confirmed buyer or supplier STEM side.');
        }

        FcosTradeCurrencyService.Context scope = activeScope(anchorId, direction, false);
        Id sideId = (Id)scope.row.get(direction + '_FX_Side__c');
        Trade_Currency_Side__c marker = new ScopedMarkerReader().readMarker(sideId, scope.key);
        verifyMarker(scope, marker);
        FcosTradeValuation.Result nativeOnly = nativeCash(marker.FX_Native_Currency__c, paymentDate, nativeAmount,
            bankName, bankCurrencyCode, bankNativeAmount, bankEvidence);
        // The signed company-rate request must precede any row locks or DML.
        FcosTradeValuation.ApprovedRate approval = FcosCompanyFxRateService.forCashValuationDate(scope.scopeId, nativeOnly.currencyCode, paymentDate);
        Capture result = new Capture();
        result.anchorId = anchorId;
        result.actorId = UserInfo.getUserId();
        result.scopeKey = scope.key;
        result.sideVersion = marker.Version__c;
        result.sideFingerprint = marker.Review_Fingerprint__c;
        result.stemId = scope.scopeId;
        result.sideId = marker.Id;
        result.partyId = scope.partyId;
        result.direction = direction;
        result.bankName = bankName;
        result.bankEvidence = bankEvidence;
        result.valuation = FcosTradeValuation.cash(nativeOnly.currencyCode, nativeAmount, paymentDate, approval);
        result.fingerprint = digest(new List<Object>{'cash-capture-payment-v2', UserInfo.getUserId(), anchorId,
            scope.key, marker.Id, marker.Version__c, marker.Review_Fingerprint__c,
            bankName, bankEvidence, nativeOnly.currencyCode, nativeOnly.nativeAmount, paymentDate,
            rateEvidence(result.valuation)});
        return result;
    }

    /** Invoke after taking the existing writer's locks. No provider lookup is made here. */
    public static void assertReviewedCapture(Capture prepared, String reviewedFingerprint) {
        FcosTradeCashService.requireV2Access();
        if (prepared == null || prepared.actorId != UserInfo.getUserId()
            || String.isBlank(reviewedFingerprint) || !reviewedFingerprint.equals(prepared.fingerprint)) {
            throw new CashValuationException('Cash or rate evidence changed. Review the payment again.');
        }
        FcosTradeCurrencyService.Context scope = activeScope(prepared.anchorId, prepared.direction, true);
        Id sideId = (Id)scope.row.get(prepared.direction + '_FX_Side__c');
        Trade_Currency_Side__c marker = new ScopedMarkerReader().readMarker(sideId, scope.key);
        verifyMarker(scope, marker);
        if (scope.key != prepared.scopeKey || marker.Id != prepared.sideId || marker.Version__c != prepared.sideVersion
            || marker.Review_Fingerprint__c != prepared.sideFingerprint
            || !prepared.valuation.currencyCode.equals(marker.FX_Native_Currency__c)) {
            throw new CashValuationException('The confirmed trading side changed. Review the payment again.');
        }
    }

    public static void assertVisibleAnchor(Id anchorId) {
        String objectName = anchorObject(anchorId);
        try {
            if (Database.query('SELECT Id FROM ' + objectName + ' WHERE Id = :anchorId',
                AccessLevel.USER_MODE).size() == 1) return;
        } catch (QueryException denied) {
            // Do not expose whether the trading line exists outside the caller's access.
        }
        throw new CashValuationException('The selected STEM cash line is unavailable.');
    }

    private static String anchorObject(Id anchorId) {
        if (anchorId != null && anchorId.getSObjectType() == STEM_Line_Item__c.SObjectType) return 'STEM_Line_Item__c';
        if (anchorId != null && anchorId.getSObjectType() == STEM_Extra_Cost__c.SObjectType) return 'STEM_Extra_Cost__c';
        throw new CashValuationException('Choose an exact confirmed buyer or supplier STEM side.');
    }

    private static FcosTradeCurrencyService.Context activeScope(Id anchorId, String direction, Boolean lockAnchor) {
        assertVisibleAnchor(anchorId);
        FcosTradeCurrencyService.Context scope = FcosTradeCurrencyService.context(anchorId, direction);
        FcosTradeCashService.assertV2StemReadAccess(scope.scopeId);
        Id stemId = scope.scopeId;
        List<SObject> anchors = Database.query('SELECT Cancelled__c FROM ' + anchorObject(anchorId)
            + ' WHERE Id = :anchorId AND STEM__c = :stemId' + (lockAnchor ? ' FOR UPDATE' : ''), AccessLevel.SYSTEM_MODE);
        if (anchors.size() != 1 || anchors[0].get('Cancelled__c') != false) {
            throw new CashValuationException('Select an active STEM cash line. The original line is cancelled or unavailable.');
        }
        // Reread the same selected anchor after its lock so side fields cannot be stale.
        return lockAnchor ? FcosTradeCurrencyService.context(anchorId, direction) : scope;
    }

    /**
     * Validate native bank matching independently of USD coverage. A matching bank row can be
     * reconciled in its own currency while an event's accountingUsd remains null.
     */
    @TestVisible private static FcosTradeValuation.Result nativeCash(
        String currencyCode, Date paymentDate, Decimal nativeAmount, String bankName,
        String bankCurrencyCode, Decimal bankNativeAmount, String bankEvidence
    ) {
        if (paymentDate == null || nativeAmount == null || nativeAmount <= 0
            || nativeAmount.setScale(2, RoundingMode.HALF_UP) != nativeAmount
            || String.isBlank(currencyCode) || !currencyCode.equals(bankCurrencyCode)
            || bankNativeAmount != nativeAmount || String.isBlank(bankName) || bankName.length() > 80
            || String.isBlank(bankEvidence) || bankEvidence.length() > 255) {
            throw new CashValuationException('Use actual dated bank cash in the same currency and exact amount. Record fees separately.');
        }
        return FcosTradeValuation.cash(currencyCode, nativeAmount, paymentDate, null);
    }

    /**
     * The caller must read the exact scoped immutable original, and check for a stored
     * completion before invoking this pre-lock rate lookup. Do not invoke for completed events.
     */
    public static Completion prepareCompletion(Trade_Cash_Event__c original) {
        FcosTradeCashService.requireV2Access();
        if (original == null) throw new CashValuationException('Select the exact pending original cash event.');
        FcosTradeCashService.assertV2StemReadAccess(original.STEM__c);
        String fingerprint = pendingOriginalFingerprint(original);
        FcosTradeValuation.ApprovedRate approval = FcosCompanyFxRateService.forCashValuationDate(
            original.STEM__c, original.FX_Native_Currency__c, original.Payment_Date__c);
        return completionFor(original, fingerprint, approval);
    }

    /** Verify persisted evidence without looking up a new rate or changing the original. */
    public static Completion storedCompletion(Trade_Cash_Event__c original, Trade_Cash_Valuation__c stored) {
        String fingerprint = pendingOriginalFingerprint(original);
        if (stored == null || stored.Cash_Event__c != original.Id
            || !fingerprint.equals(stored.Original_Fingerprint__c) || String.isBlank(stored.Rate_Id__c)
            || !Pattern.matches('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}', stored.Rate_Id__c)) {
            throw new CashValuationException('The stored cash valuation could not be verified.');
        }
        String pair = FcosTradeValuation.pairForCurrency(original.FX_Native_Currency__c);
        FcosTradeValuation.ApprovedRate rate = new FcosTradeValuation.ApprovedRate(pair, stored.Rate_Id__c,
            stored.Rate__c, stored.Effective_From__c, stored.Effective_To__c);
        Completion projected = completionFor(original, fingerprint, rate);
        if (!projected.fingerprint.equals(stored.Completion_Fingerprint__c)
            || projected.valuation.accountingUsd != stored.Cash_USD_Amount__c) {
            throw new CashValuationException('The stored cash valuation could not be verified.');
        }
        return projected;
    }

    @TestVisible private static Completion completionFor(
        Trade_Cash_Event__c original, String originalFingerprint, FcosTradeValuation.ApprovedRate approval
    ) {
        Completion result = new Completion();
        result.cashEventId = original.Id;
        result.originalFingerprint = originalFingerprint;
        result.valuation = FcosTradeValuation.cash(original.FX_Native_Currency__c, original.Cash_Native_Amount__c,
            original.Payment_Date__c, approval);
        result.fingerprint = result.valuation.pending ? null : digest(new List<Object>{
            'cash-append-valuation-v2', original.Id, originalFingerprint, rateEvidence(result.valuation)
        });
        return result;
    }

    /** The caller locks the original, then validates the prepared evidence before the single append. */
    public static void assertReadyCompletion(Trade_Cash_Event__c lockedOriginal, Completion prepared) {
        String lockedFingerprint = pendingOriginalFingerprint(lockedOriginal);
        if (prepared == null || prepared.cashEventId != lockedOriginal.Id
            || prepared.valuation == null || prepared.valuation.pending
            || !lockedFingerprint.equals(prepared.originalFingerprint)) {
            throw new CashValuationException('The exact original event and a date-covering approved rate are required.');
        }
    }

    /** The writer re-reads the same original under lock before append or persisted replay. */
    public static String pendingOriginalFingerprint(Trade_Cash_Event__c original) {
        if (original == null || original.Id == null || !FcosTradeValuation.CASH_BASIS.equals(original.FX_Valuation_Basis__c)
            || !'Payment'.equals(original.Kind__c) || original.Original_Cash_Event__c != null || original.STEM__c == null
            || original.Trade_FX_Side__c == null || original.Party__c == null || !validDirection(original.Direction__c)
            || original.Cash_USD_Amount__c != null || original.FX_Rate__c != null || original.FX_Revision__c != null
            || original.FX_Effective_At__c != null || String.isBlank(original.Operation_Id__c)
            || String.isBlank(original.FX_Native_Currency__c) || !original.FX_Native_Currency__c.equals(original.Currency__c)
            || !validFingerprint(original.Request_Fingerprint__c)) {
            throw new CashValuationException('The cash event is not an immutable pending v2 payment original.');
        }
        FcosTradeValuation.Result nativeValue = nativeCash(original.FX_Native_Currency__c, original.Payment_Date__c,
            original.Cash_Native_Amount__c, original.Bank__c, original.Bank_Currency__c,
            original.Bank_Native_Amount__c, original.Bank_Evidence__c);
        if (!nativeValue.pending) throw new CashValuationException('USD cash is already valued on capture.');
        return digest(new List<Object>{'cash-pending-original-v2', original.Id, original.STEM__c, original.Trade_FX_Side__c,
            original.Party__c, original.Direction__c, original.Operation_Id__c, original.Request_Fingerprint__c,
            original.Bank__c, original.Bank_Evidence__c, nativeValue.currencyCode, nativeValue.nativeAmount,
            nativeValue.businessDate});
    }

    private static Boolean validFingerprint(String fingerprint) {
        return !String.isBlank(fingerprint) && Pattern.matches('[a-f0-9]{64}', fingerprint);
    }

    private static Boolean validDirection(String direction) {
        return 'Buy'.equals(direction) || 'Sell'.equals(direction);
    }

    @TestVisible private static void verifyMarker(FcosTradeCurrencyService.Context scope, Trade_Currency_Side__c marker) {
        if (marker == null || !'STEM'.equals(scope.scopeType) || !'STEM'.equals(marker.Scope_Type__c)
            || marker.Scope_Id__c != String.valueOf(scope.scopeId) || marker.Party__c == null || marker.Party__c != scope.partyId
            || marker.Port__c == null || marker.Port__c != scope.portId || !validDirection(scope.direction)
            || !scope.direction.equals(marker.Direction__c) || !'USD'.equals(marker.Currency__c)
            || marker.Confirmed_At__c == null || marker.FX_Valuation_Date__c == null || marker.Version__c == null
            || !validFingerprint(marker.Review_Fingerprint__c)
            || ('USD'.equals(marker.FX_Native_Currency__c) ? marker.FX_Rate__c != null || marker.FX_Revision__c != null
                : marker.FX_Rate__c == null || marker.FX_Rate__c <= 0 || String.isBlank(marker.FX_Revision__c))
            || marker.Id != (Id)scope.row.get(scope.direction + '_FX_Side__c')
            || marker.Confirmed_At__c != (Datetime)scope.row.get(scope.direction + '_FX_Confirmed_At__c')) {
            throw new CashValuationException('The selected STEM side has no confirmed current v2 cash scope.');
        }
        FcosTradeValuation.pairForCurrency(marker.FX_Native_Currency__c);
    }

    private without sharing class ScopedMarkerReader {
        public Trade_Currency_Side__c readMarker(Id sideId, String canonicalKey) {
            if (sideId == null || String.isBlank(canonicalKey)) return null;
            List<Trade_Currency_Side__c> rows = [
                SELECT Id, Scope_Type__c, Scope_Id__c, Party__c, Port__c, Direction__c, Currency__c,
                    FX_Native_Currency__c, FX_Valuation_Date__c, FX_Rate__c, FX_Revision__c, Confirmed_At__c,
                    Version__c, Review_Fingerprint__c
                FROM Trade_Currency_Side__c WHERE Id = :sideId AND External_Key__c = :canonicalKey WITH SYSTEM_MODE LIMIT 2
            ];
            return rows.size() == 1 ? rows[0] : null;
        }
    }

    private static List<Object> rateEvidence(FcosTradeValuation.Result valuation) {
        FcosTradeValuation.ApprovedRate approval = valuation.approvedRate;
        return new List<Object>{valuation.accountingUsd, approval == null ? null : new List<Object>{
            approval.pair, approval.rateId, approval.rate.setScale(6), approval.effectiveFrom, approval.effectiveTo}};
    }

    private static String digest(List<Object> inputs) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(inputs))));
    }
}
