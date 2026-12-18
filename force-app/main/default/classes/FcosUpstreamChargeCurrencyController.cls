/** Reads independent charge terms for the authorized bidder or quote context. */
public with sharing class FcosUpstreamChargeCurrencyController {
    public class BidContext {
        @AuraEnabled public Id bidId;
        @AuraEnabled public Boolean allowHkd;
        @AuraEnabled public Id sideId;
    }

    public class BidChargePricing {
        @AuraEnabled public List<BidContext> bids = new List<BidContext>();
        @AuraEnabled public List<Supplier_Bid_Extra_Cost__c> charges = new List<Supplier_Bid_Extra_Cost__c>();
    }

    @AuraEnabled
    public static BidChargePricing loadBidChargePricing(List<Id> bidIds) {
        BidChargePricing result = new BidChargePricing();
        if (bidIds == null || bidIds.isEmpty()) return result;
        if (bidIds.size() > 100 || !Supplier_Bid__c.SObjectType.getDescribe().isAccessible()
            || !Supplier_Bid_Extra_Cost__c.SObjectType.getDescribe().isAccessible()
            || !Supplier_Bid_Extra_Cost__c.Unit_Cost__c.getDescribe().isAccessible()
            || !Supplier_Bid_Extra_Cost__c.Minimum__c.getDescribe().isAccessible()
            || !Supplier_Bid_Extra_Cost__c.Lumpsum_Cost__c.getDescribe().isAccessible()) {
            throw new AuraHandledException('Supplier Bid charge pricing is unavailable.');
        }
        Map<Id,Supplier_Bid__c> parents = new Map<Id,Supplier_Bid__c>([
            SELECT Id, Port__r.Name, Port__r.Country__c, Buy_FX_Side__c FROM Supplier_Bid__c WHERE Id IN :bidIds
        ]);
        if (parents.size() != new Set<Id>(bidIds).size()) throw new AuraHandledException('Supplier Bid charge pricing is unavailable.');
        for (Supplier_Bid__c parent : parents.values()) {
            BidContext context = new BidContext();
            context.bidId = parent.Id;
            context.allowHkd = FcosTradeCurrencyService.hongKong(parent.Port__r?.Name, parent.Port__r?.Country__c);
            context.sideId = parent.Buy_FX_Side__c;
            result.bids.add(context);
        }
        result.charges = [
            SELECT Id, Buy_Charge_Pricing__c, Buy_FX_Side__c
            FROM Supplier_Bid_Extra_Cost__c WHERE Supplier_Bid__c IN :bidIds
        ];
        return result;
    }

    public class QuoteChargePricing {
        @AuraEnabled public Boolean entryAllowed = false;
        @AuraEnabled public List<QuoteLineItem> charges = new List<QuoteLineItem>();
    }

    @AuraEnabled
    public static QuoteChargePricing loadQuoteChargePricing(Id quoteId) {
        QuoteChargePricing result = new QuoteChargePricing();
        if (quoteId == null) return result;
        if (!QuoteLineItem.SObjectType.getDescribe().isAccessible()
            || !QuoteLineItem.Supplier_Unit_Price__c.getDescribe().isAccessible()
            || !QuoteLineItem.UnitPrice.getDescribe().isAccessible()
            || !QuoteLineItem.Minimum_Buy_At__c.getDescribe().isAccessible()
            || !QuoteLineItem.Minimum_Sell_At__c.getDescribe().isAccessible()
            || !QuoteLineItem.Lumpsum_Buy_At__c.getDescribe().isAccessible()
            || !QuoteLineItem.Lumpsum_Sell_At__c.getDescribe().isAccessible()) {
            throw new AuraHandledException('Quote charge pricing is unavailable.');
        }
        List<Quote> parents = [SELECT Id, OpportunityId FROM Quote WHERE Id = :quoteId];
        if (parents.size() != 1) throw new AuraHandledException('Quote charge pricing is unavailable.');
        result.entryAllowed = FcosTradeCurrencyService.v2EntryAllowed()
            && FcosStemChargeCurrencyStore.canEditParent(parents[0].OpportunityId);
        result.charges = [
            SELECT Id, Buy_Charge_Pricing__c, Sell_Charge_Pricing__c, Buy_FX_Side__c, Sell_FX_Side__c,
                Buy_Currency__c, Sell_Currency__c, Port__r.Name, Port__r.Country__c
            FROM QuoteLineItem WHERE QuoteId = :quoteId AND (Product_Line_Item__c != null OR STEM_Extra_Charge__c = true)
        ];
        return result;
    }

    private class UpstreamChargeException extends Exception {}
    private static final Set<String> BID_FIELDS = new Set<String>{
        'Id','Enquiry__c','Product__c','Quantity__c','Is_Quantity_Range__c','Quantity_Range_Maximum__c',
        'Unit_Cost__c','Minimum__c','Lumpsum_Cost__c','Fixed__c','Unit_of_Measure__c','Supplier_Bid__c',
        'Expected_Delivery_Date__c','Supplier__c','Port__c','STEM_Extra_Charge__c','Quote__c',
        'Buy_HKD_Unit_Price__c','Buy_HKD_Minimum__c','Buy_HKD_Lumpsum__c'
    };
    private static final Set<String> QUOTE_FIELDS = new Set<String>{
        'Id','Product2Id','Quantity','IsQuantityRange__c','Quantity_Range_Maximum__c','Supplier_Unit_Price__c',
        'UnitPrice','Lumpsum_Buy_At__c','Lumpsum_Sell_At__c','Minimum_Buy_At__c','Minimum_Sell_At__c',
        'Fixed__c','Unit_of_Measure__c','Product_Line_Item__c','QuoteId','Opportunity_Line_Item__c','ETA_ETB__c',
        'Expected_Delivery_Date__c','Supplier__c','Port__c','Buyer_Payment_Term__c','Supplier_Payment_Term__c',
        'Winning__c','Nundination_Type__c'
    };
    private static Set<String> authorizedTerms = new Set<String>();

    @AuraEnabled
    public static void saveBidChargePricing(List<Supplier_Bid_Extra_Cost__c> charges, String pricingJson, List<Id> deleteIds) {
        List<SObject> rows = new List<SObject>();
        if (charges != null) rows.addAll(charges);
        save(rows, pricingJson, false, deleteIds);
    }

    @AuraEnabled
    public static void saveQuoteChargePricing(List<QuoteLineItem> charges, String pricingJson, List<Id> deleteIds) {
        List<SObject> rows = new List<SObject>();
        if (charges != null) rows.addAll(charges);
        save(rows, pricingJson, true, deleteIds);
    }

    private static void save(List<SObject> rows, String pricingJson, Boolean quoteRows, List<Id> deleteIds) {
        if (!FcosTradeCurrencyService.v2EntryAllowed() || rows.isEmpty() || rows.size() > 100
            || String.isBlank(pricingJson) || !authorizedTerms.isEmpty()) {
            throw new UpstreamChargeException('Trading FX Entry and the exact charge selection are required.');
        }
        List<Map<String,String>> requests = (List<Map<String,String>>)JSON.deserialize(pricingJson, List<Map<String,String>>.class);
        if (requests == null || requests.size() != rows.size()) throw new UpstreamChargeException('The charge selection changed.');
        String parentField = quoteRows ? 'QuoteId' : 'Supplier_Bid__c';
        Set<String> allowed = quoteRows ? QUOTE_FIELDS : BID_FIELDS;
        Set<Id> parentIds = new Set<Id>(), recordIds = new Set<Id>(), portIds = new Set<Id>(), productLineIds = new Set<Id>();
        List<SObject> creates = new List<SObject>(), updates = new List<SObject>();
        for (SObject row : rows) {
            if (row == null || !allowed.containsAll(row.getPopulatedFieldsAsMap().keySet())
                || row.get(parentField) == null || row.get('Port__c') == null) {
                throw new UpstreamChargeException('Submit only charge fields for the exact linked record and port.');
            }
            parentIds.add((Id)row.get(parentField));
            portIds.add((Id)row.get('Port__c'));
            if (quoteRows) {
                if (row.get('Product_Line_Item__c') == null) throw new UpstreamChargeException('A quote charge must link to its fuel line.');
                productLineIds.add((Id)row.get('Product_Line_Item__c'));
            }
            if (row.Id == null) creates.add(row);
            else {
                if (!recordIds.add(row.Id)) throw new UpstreamChargeException('The same charge was submitted twice.');
                SObject editable = row.getSObjectType().newSObject(row.Id);
                Set<String> fixedScope = new Set<String>(scopeFields(quoteRows));
                for (String field : row.getPopulatedFieldsAsMap().keySet()) {
                    if (!fixedScope.contains(field)) editable.put(field, row.get(field));
                }
                updates.add(editable);
            }
        }
        Set<Id> deletion = deleteIds == null ? new Set<Id>() : new Set<Id>(deleteIds);
        if (deletion.contains(null) || deletion.size() > 100) throw new UpstreamChargeException('Invalid charge removals.');
        for (Id id : deletion) {
            if (!recordIds.add(id)) throw new UpstreamChargeException('The same charge was submitted for edit and removal.');
        }
        Map<Id,SObject> parents = parentRecords(parentIds, quoteRows, false);
        Map<Id,QuoteLineItem> productLines = new Map<Id,QuoteLineItem>([
            SELECT Id, QuoteId, Supplier__c, Port__c FROM QuoteLineItem WHERE Id IN :productLineIds
        ]);
        Set<Id> editIds = recordIds.clone();
        for (SObject parent : parents.values()) {
            Id editId = quoteRows ? (Id)parent.get('OpportunityId') : parent.Id;
            if (editId == null) throw new UpstreamChargeException('The charge parent is unavailable.');
            editIds.add(editId);
        }
        if (editIds.size() > 200) throw new UpstreamChargeException('Save a smaller set of charges.');
        requireEdits(editIds);
        Map<Id,SObject> previous = chargeRecords(recordIds, quoteRows, false);
        Map<Id,Port__c> ports = new Map<Id,Port__c>([SELECT Id, Name, Country__c FROM Port__c WHERE Id IN :portIds]);
        Date day = FcosTradeValuation.hongKongDate(System.now());
        Map<String,FcosTradeValuation.ApprovedRate> rates = new Map<String,FcosTradeValuation.ApprovedRate>();
        for (Integer index = 0; index < rows.size(); index++) {
            SObject row = rows[index];
            Id parentId = (Id)row.get(parentField);
            SObject parent = parents.get(parentId);
            SObject prior = previous.get(row.Id);
            validateContext(row, prior, parent, productLines, quoteRows);
            Map<String,String> request = requests[index];
            if (request == null) throw new UpstreamChargeException('The charge pricing sides are missing.');
            for (String direction : request.keySet()) {
                String currencyCode = request.get(direction);
                FcosTradeValuation.pairForCurrency(currencyCode);
                if ((direction != 'Buy' && (direction != 'Sell' || !quoteRows))
                    || (!quoteRows && parent.get('Buy_FX_Side__c') != null)
                    || (quoteRows && row.get('Nundination_Type__c') != null && row.get('Nundination_Type__c') != direction)
                    || (prior != null && (prior.get(direction + '_FX_Side__c') != null || prior.get(direction + '_Currency__c') == 'HKD'))) {
                    throw new UpstreamChargeException('This side is controlled by its existing trade pricing.');
                }
                Port__c port = ports.get((Id)row.get('Port__c'));
                FcosTradeChargePricing.validate(parentId, direction, currencyCode, row.get('Fixed__c') == true,
                    originalTerms(row, direction, quoteRows), port?.Name, port?.Country__c);
                if (currencyCode != 'USD' && !rates.containsKey(currencyCode)) {
                    FcosTradeValuation.ApprovedRate rate = FcosCompanyFxRateService.forValuationDate(currencyCode, day);
                    if (rate == null) throw new UpstreamChargeException('No approved rate covers this charge pricing date.');
                    rates.put(currencyCode, rate);
                }
            }
        }
        Map<Id,SObject> lockedParents = parentRecords(parentIds, quoteRows, true);
        Map<Id,SObject> lockedRows = chargeRecords(recordIds, quoteRows, true);
        requireUnchanged(parents, lockedParents);
        requireUnchanged(previous, lockedRows);
        List<SObject> removed = new List<SObject>();
        for (Id id : deletion) {
            SObject row = lockedRows.get(id);
            if (!row.getSObjectType().getDescribe().isDeletable() || !parentIds.contains((Id)row.get(parentField))
                || (quoteRows && !productLineIds.contains((Id)row.get('Product_Line_Item__c')))
                || row.get('Buy_FX_Side__c') != null || row.get('Buy_Charge_Pricing__c') != null
                || (quoteRows && (row.get('Sell_FX_Side__c') != null || row.get('Sell_Charge_Pricing__c') != null))) {
                throw new UpstreamChargeException('A protected or unrelated charge cannot be removed here.');
            }
            removed.add(row);
        }
        if (day != FcosTradeValuation.hongKongDate(System.now())) throw new UpstreamChargeException('The Hong Kong pricing date changed.');
        if ((!creates.isEmpty() && !Security.stripInaccessible(AccessType.CREATABLE, creates).getRemovedFields().isEmpty())
            || (!updates.isEmpty() && !Security.stripInaccessible(AccessType.UPDATABLE, updates).getRemovedFields().isEmpty())) {
            throw new UpstreamChargeException('You do not have access to edit all submitted charge fields.');
        }
        Set<String> proofs = new Set<String>();
        for (Integer index = 0; index < rows.size(); index++) {
            SObject row = rows[index];
            for (String direction : requests[index].keySet()) {
                String currencyCode = requests[index].get(direction);
                FcosTradeChargePricing.Review review = FcosTradeChargePricing.projectAtApprovedRate(
                    (Id)row.get(parentField), row.Id, direction, currencyCode, row.get('Fixed__c') == true,
                    originalTerms(row, direction, quoteRows), day, rates.get(currencyCode)
                );
                List<String> fields = termFields(direction, quoteRows);
                row.put(fields[0], review.usd.unitPrice == null ? 0 : review.usd.unitPrice.setScale(2, RoundingMode.HALF_UP));
                row.put(fields[1], review.usd.minimum);
                row.put(fields[2], review.usd.lumpSum);
                row.put(direction + '_Charge_Pricing__c', currencyCode == 'USD' ? null : JSON.serialize(review));
                proofs.add(writeProof(row, direction, quoteRows));
            }
        }
        Savepoint checkpoint = Database.setSavepoint();
        authorizedTerms = proofs;
        try {
            if (!removed.isEmpty()) delete removed;
            if (quoteRows) {
                List<QuoteLineItem> typed = new List<QuoteLineItem>();
                for (SObject row : rows) typed.add((QuoteLineItem)row);
                upsert typed;
            } else {
                List<Supplier_Bid_Extra_Cost__c> typed = new List<Supplier_Bid_Extra_Cost__c>();
                for (SObject row : rows) typed.add((Supplier_Bid_Extra_Cost__c)row);
                upsert typed;
            }
        } catch (Exception error) {
            Database.rollback(checkpoint);
            throw error;
        } finally {
            authorizedTerms.clear();
        }
    }

    private static Map<Id,SObject> parentRecords(Set<Id> ids, Boolean quoteRows, Boolean lockRows) {
        return records(quoteRows ? 'Quote' : 'Supplier_Bid__c', ids,
            quoteRows ? 'OpportunityId' : 'Supplier__c,Port__c,Buy_FX_Side__c', lockRows);
    }

    private static Map<Id,SObject> chargeRecords(Set<Id> ids, Boolean quoteRows, Boolean lockRows) {
        return records(quoteRows ? 'QuoteLineItem' : 'Supplier_Bid_Extra_Cost__c', ids, quoteRows
            ? 'QuoteId,Product2Id,Product_Line_Item__c,Supplier__c,Port__c,Nundination_Type__c,Buy_Currency__c,Sell_Currency__c,Buy_FX_Side__c,Sell_FX_Side__c,Buy_Charge_Pricing__c,Sell_Charge_Pricing__c'
            : 'Supplier_Bid__c,Product__c,Supplier__c,Port__c,Buy_Currency__c,Buy_FX_Side__c,Buy_Charge_Pricing__c', lockRows);
    }

    private static Map<Id,SObject> records(String objectName, Set<Id> ids, String fields, Boolean lockRows) {
        if (ids.isEmpty()) return new Map<Id,SObject>();
        Map<Id,SObject> result = new Map<Id,SObject>(Database.query('SELECT Id,SystemModstamp,' + fields
            + ' FROM ' + objectName + ' WHERE Id IN :ids' + (lockRows ? ' FOR UPDATE' : '')));
        if (result.size() != ids.size()) throw new UpstreamChargeException('Every selected record must be accessible.');
        return result;
    }

    private static void requireEdits(Set<Id> ids) {
        Id actor = UserInfo.getUserId();
        Set<Id> allowed = new Set<Id>();
        for (UserRecordAccess item : [SELECT RecordId, HasEditAccess FROM UserRecordAccess WHERE UserId = :actor AND RecordId IN :ids]) {
            if (item.HasEditAccess) allowed.add(item.RecordId);
        }
        if (allowed.size() != ids.size()) throw new UpstreamChargeException('The selected charge and its parent require edit access.');
    }

    private static void requireUnchanged(Map<Id,SObject> observed, Map<Id,SObject> locked) {
        for (Id id : observed.keySet()) {
            if (observed.get(id).get('SystemModstamp') != locked.get(id).get('SystemModstamp')) {
                throw new UpstreamChargeException('The charge or parent changed during pricing. Review it again.');
            }
        }
    }

    private static void validateContext(SObject row, SObject prior, SObject parent, Map<Id,QuoteLineItem> productLines, Boolean quoteRows) {
        if (quoteRows) {
            QuoteLineItem product = productLines.get((Id)row.get('Product_Line_Item__c'));
            if (product == null || product.QuoteId != parent.Id || product.Supplier__c != row.get('Supplier__c')
                || product.Port__c != row.get('Port__c')) throw new UpstreamChargeException('The charge must match the quote fuel line.');
        } else if (parent.get('Supplier__c') != row.get('Supplier__c') || parent.get('Port__c') != row.get('Port__c')) {
            throw new UpstreamChargeException('The charge must match the supplier bid and port.');
        }
        if (prior != null) for (String field : scopeFields(quoteRows)) {
            if (prior.get(field) != row.get(field)) throw new UpstreamChargeException('A currency save cannot move an existing charge.');
        }
    }

    private static List<String> scopeFields(Boolean quoteRows) {
        return quoteRows ? new List<String>{'QuoteId','Product2Id','Product_Line_Item__c','Supplier__c','Port__c','Nundination_Type__c'}
            : new List<String>{'Supplier_Bid__c','Product__c','Supplier__c','Port__c'};
    }

    private static List<String> termFields(String direction, Boolean quoteRows) {
        if (!quoteRows) return new List<String>{'Unit_Cost__c','Minimum__c','Lumpsum_Cost__c'};
        return new List<String>{direction == 'Buy' ? 'Supplier_Unit_Price__c' : 'UnitPrice',
            'Minimum_' + direction + '_At__c','Lumpsum_' + direction + '_At__c'};
    }

    private static FcosTradeChargePricing.Terms originalTerms(SObject row, String direction, Boolean quoteRows) {
        List<String> fields = termFields(direction, quoteRows);
        Boolean fixedCharge = row.get('Fixed__c') == true;
        return new FcosTradeChargePricing.Terms(fixedCharge ? null : (Decimal)row.get(fields[0]),
            fixedCharge ? null : (Decimal)row.get(fields[1]), fixedCharge ? (Decimal)row.get(fields[2]) : null);
    }

    private static String writeProof(SObject row, String direction, Boolean quoteRows) {
        List<Object> terms = new List<Object>{row.Id, direction, row.get('Fixed__c'), row.get(direction + '_Charge_Pricing__c')};
        for (String field : scopeFields(quoteRows)) terms.add(row.get(field));
        for (String field : termFields(direction, quoteRows)) {
            Decimal price = (Decimal)row.get(field);
            String exact = price == null ? null : String.valueOf(price);
            terms.add(exact != null && exact.contains('.') ? exact.replaceAll('0+$', '').replaceAll('[.]$', '') : exact);
        }
        return JSON.serialize(terms);
    }

    public static void guard(SObject row, SObject previous, String direction) {
        Boolean quoteRows = row.getSObjectType() == QuoteLineItem.SObjectType;
        if (!quoteRows && row.getSObjectType() != Supplier_Bid_Extra_Cost__c.SObjectType) return;
        String field = direction + '_Charge_Pricing__c';
        Object before = previous == null ? null : previous.get(field);
        Object after = row.get(field);
        if (before == null && after == null) return;
        String proof = writeProof(row, direction, quoteRows);
        if (authorizedTerms.contains(proof)) return;
        if (previous == null || proof != writeProof(previous, direction, quoteRows)) {
            row.addError('Use the charge currency editor to change reviewed pricing.');
        }
    }
}
