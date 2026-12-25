/** Owns independently priced STEM extra-cost evidence and the guarded write to its USD fields. */
public with sharing class FcosStemChargeCurrencyStore {
    public class ChargeException extends Exception {}
    private static final List<String> DIRECTIONS = new List<String>{'Buy', 'Sell'};
    private static final Set<String> EDIT_FIELDS = new Set<String>{
        'Id', 'STEM__c', 'STEM_Line_Item__c', 'Product2Id__c', 'RecordTypeId', 'Supplier__c', 'Port__c',
        'Fixed__c', 'Unit_of_Measure__c', 'Payment_Term__c', 'Nundination_Type__c', 'Quantity__c',
        'Is_Quantity_Range__c', 'Quantity_Range_Max__c', 'Quantity_Delivered_Per_BDN__c', 'Unit_Cost__c',
        'Unit_Price__c', 'Minimum_Buy_At__c', 'Minimum_Sell_At__c', 'Lumpsum_Cost__c', 'Lumpsum_Price__c'
    };
    private static final Set<String> EXISTING_SCOPE_FIELDS = new Set<String>{
        'STEM__c', 'STEM_Line_Item__c', 'Product2Id__c', 'Supplier__c', 'RecordTypeId', 'Port__c', 'Nundination_Type__c'
    };
    @TestVisible private static Set<String> managedTerms = new Set<String>();

    public static void save(List<STEM_Extra_Cost__c> charges, String pricingJson, List<Id> deleteIds) {
        if (!FcosTradeCurrencyService.v2EntryAllowed() || !managedTerms.isEmpty()
            || charges == null || charges.isEmpty() || charges.size() > 100 || String.isBlank(pricingJson)) {
            throw new ChargeException('Trading FX Entry access and the exact STEM charges are required.');
        }
        List<Map<String,String>> requested = (List<Map<String,String>>)JSON.deserialize(pricingJson, List<Map<String,String>>.class);
        if (requested == null || requested.size() != charges.size() || charges[0] == null || charges[0].STEM__c == null) {
            throw new ChargeException('Review the charges and try saving again.');
        }
        Id stemId = charges[0].STEM__c;
        Set<Id> deletion = deleteIds == null ? new Set<Id>() : new Set<Id>(deleteIds);
        if (deletion.contains(null) || deletion.size() > 100) throw new ChargeException('The charge removal set is invalid.');
        Set<Id> chargeIds = new Set<Id>();
        Set<Id> lineIds = new Set<Id>();
        for (STEM_Extra_Cost__c charge : charges) {
            if (charge == null || charge.STEM__c != stemId
                || !EDIT_FIELDS.containsAll(charge.getPopulatedFieldsAsMap().keySet())) {
                throw new ChargeException('Save only the charge fields for one STEM at a time.');
            }
            if (charge.Id != null && (deletion.contains(charge.Id) || !chargeIds.add(charge.Id))) throw new ChargeException('The same charge was submitted twice.');
            if (charge.STEM_Line_Item__c != null) lineIds.add(charge.STEM_Line_Item__c);
        }
        List<STEM__c> parents = [SELECT Id, Account__c, Port__c, Port__r.Name, Port__r.Country__c FROM STEM__c WHERE Id = :stemId];
        if (parents.size() != 1 || !canEditParent(parents[0].Account__c)) {
            throw new ChargeException('You need edit access to the STEM sharing parent.');
        }
        STEM__c parent = parents[0];
        if ([SELECT count() FROM STEM_Line_Item__c WHERE STEM__c = :stemId AND Id IN :lineIds] != lineIds.size()) {
            throw new ChargeException('Each selected product must belong to this STEM.');
        }
        Set<Id> existingIds = chargeIds.clone();
        existingIds.addAll(deletion);
        Map<Id,STEM_Extra_Cost__c> observed = readExisting(stemId, existingIds, false);
        requireEditAccess(existingIds);
        if (observed.size() != existingIds.size()) throw new ChargeException('Every selected charge must belong to this STEM.');
        Date pricingDate = FcosTradeValuation.hongKongDate(System.now());
        Map<String,FcosTradeValuation.ApprovedRate> rates = approvedRates(charges, requested, pricingDate, parent, observed);
        List<STEM__c> lockedParents = [SELECT Id, Account__c, Port__c, Port__r.Name, Port__r.Country__c FROM STEM__c WHERE Id = :stemId FOR UPDATE];
        if (lockedParents.size() != 1 || lockedParents[0].Account__c != parent.Account__c
            || lockedParents[0].Port__c != parent.Port__c || lockedParents[0].Port__r?.Name != parent.Port__r?.Name
            || lockedParents[0].Port__r?.Country__c != parent.Port__r?.Country__c
            || pricingDate != FcosTradeValuation.hongKongDate(System.now())) {
            throw new ChargeException('The STEM or Hong Kong pricing date changed. Review the charges again.');
        }
        Map<Id,STEM_Extra_Cost__c> previous = readExisting(stemId, existingIds, true);
        if (previous.size() != existingIds.size()) throw new ChargeException('Every selected charge must belong to this STEM.');
        for (Id id : existingIds) {
            if (previous.get(id).SystemModstamp != observed.get(id).SystemModstamp) {
                throw new ChargeException('A charge changed during pricing. Reload the STEM and review it again.');
            }
        }
        List<STEM_Extra_Cost__c> removed = new List<STEM_Extra_Cost__c>();
        for (Id id : deletion) {
            STEM_Extra_Cost__c row = previous.get(id);
            if (row.STEM_Line_Item__c == null || !lineIds.contains(row.STEM_Line_Item__c)
                || protectedCharge(row) || row.Buy_FX_Side__c != null || row.Sell_FX_Side__c != null
                || row.Buy_Charge_Pricing__c != null || row.Sell_Charge_Pricing__c != null
                || !STEM_Extra_Cost__c.SObjectType.getDescribe().isDeletable()) {
                throw new ChargeException('This pricing save cannot remove a protected or unrelated charge.');
            }
            removed.add(row);
        }
        assertFieldAccess(charges, previous);
        Set<String> candidateTerms = new Set<String>();
        for (Integer index = 0; index < charges.size(); index++) {
            STEM_Extra_Cost__c charge = charges[index];
            if (protectedCharge(previous.get(charge.Id))) throw new ChargeException('This charge is issued or managed by another workflow.');
            for (String direction : requested[index].keySet()) {
                apply(charge, previous.get(charge.Id), parent, direction, requested[index].get(direction), pricingDate, rates);
                candidateTerms.add(writeKey(charge, direction));
            }
        }
        Savepoint checkpoint = Database.setSavepoint();
        managedTerms = candidateTerms;
        try {
            if (!removed.isEmpty()) delete removed;
            upsert charges;
        } catch (Exception error) {
            Database.rollback(checkpoint);
            throw error;
        } finally {
            managedTerms.clear();
        }
    }

    private static Map<Id,STEM_Extra_Cost__c> readExisting(Id stemId, Set<Id> ids, Boolean locked) {
        if (ids.isEmpty()) return new Map<Id,STEM_Extra_Cost__c>();
        String statement = 'SELECT Id, SystemModstamp, STEM__c, STEM_Line_Item__c, Product2Id__c, Supplier__c, RecordTypeId, Port__c, Cancelled__c, Fixed__c,'
            + ' Nundination_Type__c, Master_Contract_Source__c, Hong_Kong_Bundle_Managed__c, Buyer_Invoice__c, Supplier_Invoice__c,'
            + ' Reissue_Of_Buyer_Invoice__c, Reissue_Of_Supplier_Invoice__c, Buy_FX_Side__c, Sell_FX_Side__c, Buy_Currency__c, Sell_Currency__c,'
            + ' Buy_Charge_Pricing__c, Sell_Charge_Pricing__c FROM STEM_Extra_Cost__c WHERE STEM__c = :stemId AND Id IN :ids'
            + (locked ? ' FOR UPDATE' : '');
        return new Map<Id,STEM_Extra_Cost__c>((List<STEM_Extra_Cost__c>)Database.query(statement));
    }

    private static Boolean protectedCharge(STEM_Extra_Cost__c row) {
        return row != null && (row.Cancelled__c || row.Master_Contract_Source__c || row.Hong_Kong_Bundle_Managed__c
            || row.Buyer_Invoice__c != null || row.Supplier_Invoice__c != null
            || row.Reissue_Of_Buyer_Invoice__c != null || row.Reissue_Of_Supplier_Invoice__c != null);
    }

    private static void requireEditAccess(Set<Id> ids) {
        if (ids.isEmpty()) return;
        Id actor = UserInfo.getUserId();
        Set<Id> allowed = new Set<Id>();
        for (UserRecordAccess access : [SELECT RecordId, HasEditAccess FROM UserRecordAccess WHERE UserId = :actor AND RecordId IN :ids]) {
            if (access.HasEditAccess) allowed.add(access.RecordId);
        }
        if (allowed.size() != ids.size()) throw new ChargeException('You need edit access to every selected charge.');
    }

    public static Boolean canEditParent(Id accountId) {
        if (accountId == null) return false;
        Id actor = UserInfo.getUserId();
        List<UserRecordAccess> access = [SELECT RecordId, HasEditAccess FROM UserRecordAccess WHERE UserId = :actor AND RecordId = :accountId];
        return access.size() == 1 && access[0].HasEditAccess;
    }

    private static void assertFieldAccess(List<STEM_Extra_Cost__c> charges, Map<Id,STEM_Extra_Cost__c> previous) {
        List<STEM_Extra_Cost__c> creates = new List<STEM_Extra_Cost__c>();
        List<STEM_Extra_Cost__c> updates = new List<STEM_Extra_Cost__c>();
        for (STEM_Extra_Cost__c charge : charges) {
            if (charge.Id == null) creates.add(charge);
            else {
                STEM_Extra_Cost__c prior = previous.get(charge.Id);
                STEM_Extra_Cost__c requested = new STEM_Extra_Cost__c(Id=charge.Id);
                for (String field : charge.getPopulatedFieldsAsMap().keySet()) {
                    if (!EXISTING_SCOPE_FIELDS.contains(field)) requested.put(field, charge.get(field));
                    else if (charge.get(field) != prior.get(field)) {
                        throw new ChargeException('A currency save cannot move an existing charge or replace its product or supplier.');
                    }
                }
                updates.add(requested);
            }
        }
        if ((!creates.isEmpty() && !Security.stripInaccessible(AccessType.CREATABLE, creates).getRemovedFields().isEmpty())
            || (!updates.isEmpty() && !Security.stripInaccessible(AccessType.UPDATABLE, updates).getRemovedFields().isEmpty())) {
            throw new ChargeException('You do not have access to edit all submitted charge fields.');
        }
    }

    private static Map<String,FcosTradeValuation.ApprovedRate> approvedRates(
        List<STEM_Extra_Cost__c> charges, List<Map<String,String>> requested, Date pricingDate, STEM__c parent,
        Map<Id,STEM_Extra_Cost__c> observed
    ) {
        Map<String,FcosTradeValuation.ApprovedRate> rates = new Map<String,FcosTradeValuation.ApprovedRate>();
        for (Integer index = 0; index < charges.size(); index++) {
            STEM_Extra_Cost__c charge = charges[index];
            STEM_Extra_Cost__c previous = observed.get(charge.Id);
            Map<String,String> row = requested[index];
            if (row == null) throw new ChargeException('Each charge must include its selected pricing sides.');
            for (String direction : row.keySet()) {
                if (!DIRECTIONS.contains(direction)) throw new ChargeException('Choose a supplier or buyer currency.');
                String currencyCode = row.get(direction);
                FcosTradeValuation.pairForCurrency(currencyCode);
                FcosTradeChargePricing.Terms original = termsFor(charge, direction);
                FcosTradeChargePricing.validate(
                    parent.Id, direction, currencyCode, charge.Fixed__c == true, original,
                    parent.Port__r?.Name, parent.Port__r?.Country__c
                );
                String saved = previous == null ? null : (String)previous.get(direction + '_Charge_Pricing__c');
                if (currencyCode != 'USD' && !rates.containsKey(currencyCode)
                    && existingReview(saved, currencyCode, original) == null) {
                    FcosTradeValuation.ApprovedRate approval = FcosCompanyFxRateService.forValuationDate(currencyCode, pricingDate);
                    if (approval == null) {
                        throw new ChargeException('No approved ' + currencyCode + ' rate covers this Hong Kong pricing date.');
                    }
                    rates.put(currencyCode, approval);
                }
            }
        }
        return rates;
    }

    private static FcosTradeChargePricing.Terms termsFor(STEM_Extra_Cost__c charge, String direction) {
        Boolean buy = direction == 'Buy';
        Boolean fixedCharge = charge.Fixed__c == true;
        return new FcosTradeChargePricing.Terms(
            fixedCharge ? null : (buy ? charge.Unit_Cost__c : charge.Unit_Price__c),
            fixedCharge ? null : (buy ? charge.Minimum_Buy_At__c : charge.Minimum_Sell_At__c),
            fixedCharge ? (buy ? charge.Lumpsum_Cost__c : charge.Lumpsum_Price__c) : null
        );
    }

    @TestVisible private static void apply(
        STEM_Extra_Cost__c charge, STEM_Extra_Cost__c previous, STEM__c parent, String direction,
        String currencyCode, Date pricingDate, Map<String,FcosTradeValuation.ApprovedRate> rates
    ) {
        Boolean buy = direction == 'Buy';
        if (charge.Nundination_Type__c != null && charge.Nundination_Type__c != direction) {
            throw new ChargeException('A transport charge can only be priced on its own side.');
        }
        if (previous != null && (protectedCharge(previous)
            || (buy ? previous.Buy_FX_Side__c != null || previous.Buy_Currency__c == 'HKD'
                : previous.Sell_FX_Side__c != null || previous.Sell_Currency__c == 'HKD')
            || previous.STEM_Line_Item__c != charge.STEM_Line_Item__c || previous.Product2Id__c != charge.Product2Id__c
            || previous.Supplier__c != charge.Supplier__c || previous.Nundination_Type__c != charge.Nundination_Type__c)) {
            throw new ChargeException('This charge is issued, managed by another pricing workflow, or changed scope.');
        }
        String unitField = buy ? 'Unit_Cost__c' : 'Unit_Price__c';
        String minimumField = buy ? 'Minimum_Buy_At__c' : 'Minimum_Sell_At__c';
        String lumpField = buy ? 'Lumpsum_Cost__c' : 'Lumpsum_Price__c';
        String evidenceField = direction + '_Charge_Pricing__c';
        Boolean fixedCharge = charge.Fixed__c == true;
        FcosTradeChargePricing.Terms terms = termsFor(charge, direction);
        String saved = previous == null ? null : (String)previous.get(evidenceField);
        FcosTradeChargePricing.Review review = existingReview(saved, currencyCode, terms);
        if (review == null) {
            review = FcosTradeChargePricing.projectAtApprovedRate(
                parent.Id, charge.Id, direction, currencyCode, fixedCharge, terms, pricingDate, rates.get(currencyCode)
            );
            saved = currencyCode == 'USD' ? null : JSON.serialize(review);
        }
        Decimal usdUnit = review.usd.unitPrice;
        charge.put(unitField, usdUnit == null ? 0 : usdUnit.setScale(2, RoundingMode.HALF_UP));
        charge.put(minimumField, review.usd.minimum);
        charge.put(lumpField, review.usd.lumpSum);
        charge.put(direction + '_USD_Unit_Price_Precise__c', usdUnit == null ? 0 : usdUnit);
        charge.put(evidenceField, saved);
    }

    private static FcosTradeChargePricing.Review existingReview(
        String saved, String currencyCode, FcosTradeChargePricing.Terms original
    ) {
        if (String.isBlank(saved)) return null;
        FcosTradeChargePricing.Review review = (FcosTradeChargePricing.Review)JSON.deserialize(
            saved, FcosTradeChargePricing.Review.class
        );
        if (review == null || review.original == null || review.usd == null
            || review.currencyCode == null || String.isBlank(review.fingerprint)) {
            throw new ChargeException('The saved charge currency evidence is incomplete.');
        }
        return review.currencyCode == currencyCode && review.original.unitPrice == original.unitPrice
            && review.original.minimum == original.minimum && review.original.lumpSum == original.lumpSum ? review : null;
    }

    @TestVisible private static String writeKey(SObject row, String direction) {
        Boolean buy = direction == 'Buy';
        return JSON.serialize(new List<Object>{
            row.Id, row.get('STEM__c'), row.get('STEM_Line_Item__c'), row.get('Product2Id__c'), row.get('Supplier__c'),
            row.get('Nundination_Type__c'), row.get('Fixed__c') == true, direction, row.get(direction + '_Charge_Pricing__c'),
            normalizedAmount((Decimal)row.get(buy ? 'Unit_Cost__c' : 'Unit_Price__c')),
            normalizedAmount((Decimal)row.get(buy ? 'Minimum_Buy_At__c' : 'Minimum_Sell_At__c')),
            normalizedAmount((Decimal)row.get(buy ? 'Lumpsum_Cost__c' : 'Lumpsum_Price__c')),
            normalizedAmount((Decimal)row.get(direction + '_USD_Unit_Price_Precise__c'))
        });
    }

    private static String normalizedAmount(Decimal amount) {
        if (amount == null) return null;
        String exact = String.valueOf(amount);
        return exact.contains('.') ? exact.replaceAll('0+$', '').replaceAll('[.]$', '') : exact;
    }

    public static Boolean verifyManagedTerms(SObject row, SObject previous, String direction) {
        if (row.getSObjectType() != STEM_Extra_Cost__c.SObjectType) return false;
        if (!managedTerms.isEmpty() && managedTerms.contains(writeKey(row, direction))) return true;
        String field = direction + '_Charge_Pricing__c';
        Object before = previous == null ? null : previous.get(field);
        Object after = row.get(field);
        if (before != after || (before != null && writeKey(row, direction) != writeKey(previous, direction))) {
            row.addError('Use the STEM charge currency editor to change reviewed pricing.');
        }
        return false;
    }
}
