/** Side-level currencyCode consistency. All snapshot changes pass through a reviewed server action. */
public with sharing class FcosTradeCurrencyService {
    public class TradeFxException extends Exception {}
    @TestVisible private static Boolean managedWrite = false;
    private static Set<Id> fixtureWriteRows;
    private static Context fixtureWriteContext;
    private static Set<Id> fixtureTeardownRows;
    private static String fixtureTeardownDirection;
    private static Id fixtureTeardownSide;
    private static Context v2WriteContext;
    private static Set<Id> v2WriteRows;
    private static Set<Id> v2TriggerSideIds;
    private static Map<String,Trade_Currency_Side__c> v2LineageInsertions;
    @TestVisible private static Fcos_Trading_FX_Setting__c v2EntrySettingsOverride;
    private static final Set<String> TYPES = new Set<String>{'Supplier_Bid__c','Supplier_Bid_Extra_Cost__c','QuoteLineItem','STEM_Line_Item__c','STEM_Extra_Cost__c'};
    public class Context {
        public SObject row;
        public String objectName;
        public String scopeType;
        public Id scopeId;
        public Id v2EditRootId;
        public Id partyId;
        public Id portId;
        public String portName;
        public String portCountry;
        public String direction;
        public String key;
        public String priceField;
        public Boolean formulaPrice = false;
    }
    public class Review {
        @AuraEnabled public Boolean enabled;
        @AuraEnabled public Boolean managedPrice;
        @AuraEnabled public String currencyCode;
        @AuraEnabled public String direction;
        @AuraEnabled public String fingerprint;
        @AuraEnabled public Decimal nativeUnitPrice;
        @AuraEnabled public Decimal usdUnitPrice;
        @AuraEnabled public Decimal rate;
        @AuraEnabled public String rateId;
        @AuraEnabled public Datetime confirmedAt;
        @AuraEnabled public Boolean hongKong;
        @AuraEnabled public Boolean needsConfirmation;
    }
    public class V2PricingRequest {
        public Id recordId;
        public String direction;
        public String currencyCode;
        public Map<Id,FcosTradeSideValuation.Prices> nativePricesById;
        public String amendmentReason;
    }
    public class V2Review {
        public String fingerprint;
        public Date confirmationDate;
        public FcosTradeValuation.ApprovedRate approvedRate;
        public Map<Id,FcosTradeSideValuation.Prices> usdPricesById = new Map<Id,FcosTradeSideValuation.Prices>();
    }
    public class V2PricingScope {
        public Boolean supported = false;
        public Boolean entryAllowed = false;
        public Boolean confirmedV2 = false;
        public Boolean amendmentRequired = false;
        public String nativeCurrencyCode;
        public Date valuationDate;
        public List<String> allowedCurrencies = new List<String>();
        public List<V2ScopeRow> rows = new List<V2ScopeRow>();
    }
    public class V2ScopeRow {
        public Id rowId;
        public String objectName;
        public Boolean supportsCharges;
        public Boolean fixedCharge;
        public String unitPrice;
        public String minimum;
        public String lumpSum;
        public String usdUnitPrice;
        public String usdMinimum;
        public String usdLumpSum;
    }
    private class V2Plan {
        public Context ctx;
        public Trade_Currency_Side__c previous;
        public List<SObject> rows;
        public Set<Id> triggerSideIds = new Set<Id>();
        public V2Review review = new V2Review();
    }
    private static String prefix(String direction) {
        if (direction != 'Buy' && direction != 'Sell') throw new TradeFxException('Choose the buyer or supplier side.');
        return direction + '_';
    }
    private static String fields(String direction) {
        String p = prefix(direction);
        return p+'USD_Unit_Price_Precise__c,'+p+'Currency__c,'+p+'HKD_Unit_Price__c,'+p+'HKD_Minimum__c,'+p+'HKD_Lumpsum__c,'+p+'FX_Rate__c,'+p+'FX_Revision__c,'+p+'FX_Confirmed_At__c,'+p+'FX_Side__c';
    }
    public static Context context(Id recordId, String direction) {
        return context(recordId, direction, false);
    }

    private static Context context(Id recordId, String direction, Boolean includeV2EditRoot) {
        prefix(direction);
        String objectName = recordId.getSObjectType().getDescribe().getName();
        if (!TYPES.contains(objectName) || ((objectName == 'Supplier_Bid__c' || objectName == 'Supplier_Bid_Extra_Cost__c') && direction != 'Buy')) throw new TradeFxException('This record does not support this trading side.');
        String selectFields = 'Id,'+fields(direction);
        if (objectName == 'Supplier_Bid__c') selectFields += ',Supplier__c,Port__c,Port__r.Name,Port__r.Country__c,Supplier_Unit_Price__c';
        else if(objectName=='Supplier_Bid_Extra_Cost__c') selectFields+=',Supplier_Bid__c,Quote__c,Supplier__c,Port__c,Port__r.Name,Port__r.Country__c,Unit_Cost__c,Minimum__c,Lumpsum_Cost__c';
        else if (objectName == 'QuoteLineItem') selectFields += ',QuoteId,Quote.Quote_Buyer__c,Supplier__c,Port__c,Port__r.Name,Port__r.Country__c,UnitPrice,Supplier_Unit_Price__c';
        else if (objectName == 'STEM_Line_Item__c') selectFields += ',STEM__c,STEM__r.Account__c,STEM__r.Port__c,STEM__r.Port__r.Name,STEM__r.Port__r.Country__c,Original_Supplier__c,Unit_Buy_At__c,Unit_Sell_At__c,Master_Contract_Source__c,Buyer_Invoice__c,Supplier_Invoice__c';
        else selectFields += ',STEM__c,STEM__r.Account__c,STEM__r.Port__c,STEM__r.Port__r.Name,STEM__r.Port__r.Country__c,Supplier__c,Unit_Cost__c,Unit_Price__c,Buyer_Invoice__c,Supplier_Invoice__c';
        Boolean stemHasPrincipal = objectName.startsWith('STEM_') && STEM__c.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode');
        if(stemHasPrincipal) selectFields += ',STEM__r.CurrencyIsoCode';
        if(objectName=='QuoteLineItem' && Quote.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) selectFields+=',Quote.CurrencyIsoCode';
        if (includeV2EditRoot && objectName == 'QuoteLineItem') selectFields += ',Quote.OpportunityId';
        List<SObject> records = Database.query('SELECT '+selectFields+' FROM '+objectName+' WHERE Id = :recordId');
        if (records.isEmpty()) throw new TradeFxException('The trading record is unavailable.');
        Context ctx = new Context(); ctx.row = records[0]; ctx.objectName = objectName; ctx.direction = direction;
        if (objectName.startsWith('STEM_')) {
            ctx.scopeType = 'STEM'; ctx.scopeId = (Id)ctx.row.get('STEM__c');
            SObject stem = ctx.row.getSObject('STEM__r');
            ctx.partyId = direction == 'Sell' ? (Id)stem.get('Account__c') : (Id)ctx.row.get(objectName == 'STEM_Line_Item__c' ? 'Original_Supplier__c' : 'Supplier__c');
            ctx.portId = (Id)stem.get('Port__c');
            ctx.portName = stem.getSObject('Port__r') == null ? '' : (String)stem.getSObject('Port__r').get('Name');
            ctx.portCountry = stem.getSObject('Port__r') == null ? '' : (String)stem.getSObject('Port__r').get('Country__c');
            ctx.priceField = objectName == 'STEM_Line_Item__c' ? (direction == 'Buy' ? 'Unit_Buy_At__c' : 'Unit_Sell_At__c') : (direction == 'Buy' ? 'Unit_Cost__c' : 'Unit_Price__c');
            ctx.formulaPrice = objectName == 'STEM_Line_Item__c' && ctx.row.get('Master_Contract_Source__c') == true;
            if(stemHasPrincipal && stem.get('CurrencyIsoCode') != 'USD') throw new TradeFxException('The STEM principal currency must be USD before managed trading can be recorded.');
        } else {
            ctx.scopeType = objectName == 'Supplier_Bid__c' || objectName=='Supplier_Bid_Extra_Cost__c' ? 'Bid' : 'Offer';
            ctx.scopeId = objectName == 'Supplier_Bid__c' ? recordId : objectName=='Supplier_Bid_Extra_Cost__c' ? (Id)ctx.row.get('Supplier_Bid__c') : (Id)ctx.row.get('QuoteId');
            ctx.partyId = direction == 'Buy' ? (Id)ctx.row.get('Supplier__c') : (Id)ctx.row.getSObject('Quote').get('Quote_Buyer__c');
            ctx.portId = (Id)ctx.row.get('Port__c');
            ctx.portName = ctx.row.getSObject('Port__r') == null ? '' : (String)ctx.row.getSObject('Port__r').get('Name');
            ctx.portCountry = ctx.row.getSObject('Port__r') == null ? '' : (String)ctx.row.getSObject('Port__r').get('Country__c');
            ctx.priceField = objectName=='Supplier_Bid_Extra_Cost__c' ? 'Unit_Cost__c' : direction == 'Buy' ? 'Supplier_Unit_Price__c' : 'UnitPrice';
        }
        if(objectName=='QuoteLineItem' && Quote.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode') && ctx.row.getSObject('Quote').get('CurrencyIsoCode')!='USD') throw new TradeFxException('The Offer principal currency must be USD before native HKD trading can be recorded.');
        if (ctx.scopeId == null || ctx.partyId == null || ctx.portId == null) throw new TradeFxException('Set the delivery port and trading counterparty first.');
        ctx.key = ctx.scopeType + ':' + ctx.scopeId + ':' + ctx.portId + ':' + direction + ':' + ctx.partyId;
        if (includeV2EditRoot) {
            if (ctx.scopeType == 'STEM') ctx.v2EditRootId = (Id)ctx.row.getSObject('STEM__r').get('Account__c');
            else if (ctx.scopeType == 'Offer') ctx.v2EditRootId = (Id)ctx.row.getSObject('Quote')?.get('OpportunityId');
            else ctx.v2EditRootId = ctx.scopeId;
        }
        return ctx;
    }
    public static Boolean hongKong(String portName) {
        return portName != null && (portName.trim().toLowerCase() == 'hong kong' || portName.trim().toLowerCase() == 'hk');
    }
    private static Trade_Currency_Side__c side(Context ctx, Boolean lockRecord) {
        String sideKey = ctx.key;
        List<Trade_Currency_Side__c> rows = FcosTradeEvidenceStore.sidesByKeys(new Set<String>{sideKey},lockRecord);
        return rows.isEmpty() ? null : rows[0];
    }
    public static Boolean hongKong(String portName,String country) {
        return hongKong(portName) || hongKong(country);
    }
    private static Decimal amount(SObject row, String field) { return row.get(field) == null ? 0 : (Decimal)row.get(field); }
    public static Decimal usdUnitPrice(SObject row,String direction,String legacyField) {
        Decimal precise=(Decimal)row.get(direction+'_USD_Unit_Price_Precise__c');
        return precise==null?amount(row,legacyField):precise;
    }
    public static Review review(Id recordId, String direction, FcosCompanyFxRateService.Snapshot currentRate) {
        Context ctx = context(recordId, direction);
        Trade_Currency_Side__c leg = side(ctx, false);
        return reviewContext(ctx, leg, currentRate, sideRows(ctx), FcosCompanyFxRateService.enabled());
    }
    private static Review reviewContext(Context ctx, Trade_Currency_Side__c leg, FcosCompanyFxRateService.Snapshot currentRate,
        List<SObject> rows, Boolean enabled) {
        String direction = ctx.direction;
        String p = prefix(direction);
        Review result = new Review(); result.enabled = enabled; result.direction = direction;
        result.currencyCode = leg == null ? (String)ctx.row.get(p+'Currency__c') : leg.Currency__c;
        if (String.isBlank(result.currencyCode)) result.currencyCode = 'USD';
        result.confirmedAt = leg == null ? null : leg.Confirmed_At__c;
        result.managedPrice = result.confirmedAt != null || ctx.row.get(p+'Currency__c') == 'HKD'
            || ctx.row.get(p+'USD_Unit_Price_Precise__c') != null;
        result.hongKong = hongKong(ctx.portName,ctx.portCountry) && !ctx.formulaPrice;
        result.rate = result.confirmedAt != null ? leg.FX_Rate__c : currentRate == null ? null : currentRate.usdHkdRate;
        result.rateId = result.confirmedAt != null ? leg.FX_Revision__c : currentRate == null ? null : currentRate.rateId;
        result.usdUnitPrice = usdUnitPrice(ctx.row,direction,ctx.priceField);
        result.nativeUnitPrice = result.currencyCode == 'HKD' ? amount(ctx.row,p+'HKD_Unit_Price__c') : result.usdUnitPrice;
        if (result.currencyCode == 'HKD' && result.rate != null && result.rate > 0) result.usdUnitPrice=result.nativeUnitPrice/result.rate;
        result.fingerprint = fingerprint(ctx, leg, result.rateId, rows);
        result.needsConfirmation = result.confirmedAt == null || leg.Review_Fingerprint__c != result.fingerprint;
        return result;
    }
    private static String fingerprint(Context ctx, Trade_Currency_Side__c leg, String rateId) {
        return fingerprint(ctx, leg, rateId, sideRows(ctx));
    }
    private static String fingerprint(Context ctx, Trade_Currency_Side__c leg, String rateId, List<SObject> rows) {
        List<String> values = new List<String>{ctx.key, leg != null && leg.Currency__c=='HKD' ? rateId : null, leg == null ? 'USD' : leg.Currency__c, leg == null ? '1' : String.valueOf(leg.Version__c)};
        for (SObject row : rows) {
            Map<String,Object> financial = row.getPopulatedFieldsAsMap().clone();
            financial.remove('Buyer_Invoice__c'); financial.remove('Supplier_Invoice__c');
            // Counterparty prices do not invalidate this side's independent confirmation.
            for (String opposite : ctx.direction == 'Buy'
                ? new List<String>{'UnitPrice','Unit_Sell_At__c','Unit_Price__c','Minimum_Sell_At__c','Lumpsum_Price__c','Lumpsum_Sell_At__c'}
                : new List<String>{'Supplier_Unit_Price__c','Unit_Buy_At__c','Unit_Cost__c','Minimum_Buy_At__c','Lumpsum_Cost__c','Lumpsum_Buy_At__c'}) financial.remove(opposite);
            List<String> keys=new List<String>(financial.keySet());keys.sort();
            for(String field:keys) values.add(field+'='+JSON.serialize(financial.get(field)));
        }
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(String.join(values,'|'))));
    }
    private static List<SObject> sideRows(Context ctx) {
        Id scopeId = ctx.scopeId, partyId = ctx.partyId, portId = ctx.portId;
        String p = prefix(ctx.direction);
        List<SObject> rows = new List<SObject>();
        if (ctx.scopeType == 'Bid') {
            rows.addAll(Database.query('SELECT Id,'+fields(ctx.direction)+',Supplier_Unit_Price__c FROM Supplier_Bid__c WHERE Id = :scopeId ORDER BY Id'));
            rows.addAll(Database.query('SELECT Id,'+fields(ctx.direction)+',Unit_Cost__c,Minimum__c,Lumpsum_Cost__c,Quantity__c,Fixed__c,Unit_of_Measure__c FROM Supplier_Bid_Extra_Cost__c WHERE Supplier_Bid__c=:scopeId ORDER BY Id'));
        } else if (ctx.scopeType == 'Offer') {
            rows.addAll(Database.query('SELECT Id,'+fields(ctx.direction)+',Quantity,UnitPrice,Supplier_Unit_Price__c,Minimum_Buy_At__c,Minimum_Sell_At__c,Lumpsum_Buy_At__c,Lumpsum_Sell_At__c FROM QuoteLineItem WHERE QuoteId = :scopeId AND Port__c = :portId'+(ctx.direction == 'Buy' ? ' AND Supplier__c = :partyId' : '')+' ORDER BY Id'));
        } else {
            rows.addAll(Database.query('SELECT Id,'+fields(ctx.direction)+',Quantity__c,Quantity_Delivered_Per_BDN__c,Unit_of_Measure__c,Unit_Buy_At__c,Unit_Sell_At__c,Buyer_Invoice__c,Supplier_Invoice__c,Master_Contract_Source__c FROM STEM_Line_Item__c WHERE STEM__c = :scopeId AND Cancelled__c = false'+(ctx.direction == 'Buy' ? ' AND Original_Supplier__c = :partyId' : '')+' ORDER BY Id'));
            rows.addAll(Database.query('SELECT Id,'+fields(ctx.direction)+',Quantity__c,Quantity_Delivered_Per_BDN__c,Unit_of_Measure__c,Fixed__c,Nundination_Type__c,Unit_Cost__c,Unit_Price__c,Minimum_Buy_At__c,Minimum_Sell_At__c,Lumpsum_Cost__c,Lumpsum_Price__c,Buyer_Invoice__c,Supplier_Invoice__c FROM STEM_Extra_Cost__c WHERE STEM__c = :scopeId AND Cancelled__c = false'+(ctx.direction == 'Buy' ? ' AND Supplier__c = :partyId' : '')+' ORDER BY Id'));
        }
        return rows;
    }
    private static String priceField(SObject row, String direction) {
        String name = row.getSObjectType().getDescribe().getName();
        if (name == 'STEM_Line_Item__c') return direction == 'Buy' ? 'Unit_Buy_At__c' : 'Unit_Sell_At__c';
        if(name=='Supplier_Bid_Extra_Cost__c') return 'Unit_Cost__c';
        if (name == 'STEM_Extra_Cost__c') return direction == 'Buy' ? 'Unit_Cost__c' : 'Unit_Price__c';
        return direction == 'Buy' ? 'Supplier_Unit_Price__c' : 'UnitPrice';
    }
    public static Review save(Id recordId, String direction, String currencyCode, Decimal nativeUnitPrice, String reviewedFingerprint, FcosCompanyFxRateService.Snapshot currentRate, Boolean confirmSide) {
        return saveReviewed(recordId,direction,currencyCode,nativeUnitPrice,reviewedFingerprint,currentRate,confirmSide,null,null);
    }
    public static Review amend(Id recordId,String direction,String currencyCode,Decimal nativeUnitPrice,String reviewedFingerprint,FcosCompanyFxRateService.Snapshot currentRate,String reason) {
        if (!FeatureManagement.checkPermission('Fcos_Trading_FX_Amend') || String.isBlank(reason) || reason.trim().length()<5) throw new TradeFxException('An authorized amendment and specific reason are required.');
        return saveReviewed(recordId,direction,currencyCode,nativeUnitPrice,reviewedFingerprint,currentRate,false,reason.trim(),null);
    }

    // The v2 writer remains an internal Apex entry point. The caller owns the eventual rollout across dependent workflows.
    public static V2Review reviewV2(V2PricingRequest proposed) {
        Context ctx = v2Context(proposed);
        Date confirmationDate = FcosTradeValuation.hongKongDate(System.now());
        FcosTradeValuation.ApprovedRate approval = FcosCompanyFxRateService.forValuationDate(proposed.currencyCode, confirmationDate);
        return prepareV2(ctx, proposed, confirmationDate, approval, false).review;
    }

    public static Id confirmV2(V2PricingRequest proposed, String reviewedFingerprint) {
        return confirmReviewedSides(new List<V2PricingRequest>{proposed}, new List<String>{reviewedFingerprint})[0];
    }

    // Resolve every rate before acquiring locks or writing. Both sides of a line
    // must pass their own displayed review before either is committed.
    public static List<Id> confirmReviewedSides(List<V2PricingRequest> requests, List<String> fingerprints) {
        if (managedWrite || requests == null || requests.isEmpty() || requests.size() > 2 ||
            fingerprints == null || fingerprints.size() != requests.size()) {
            throw new TradeFxException('Review the trading prices before saving.');
        }
        Date pricingDate = FcosTradeValuation.hongKongDate(System.now());
        List<Context> originals = new List<Context>();
        List<FcosTradeValuation.ApprovedRate> rates = new List<FcosTradeValuation.ApprovedRate>();
        Set<String> directions = new Set<String>();
        for (Integer i = 0; i < requests.size(); i++) {
            V2PricingRequest request = requests[i];
            Context ctx = v2Context(request);
            if (String.isBlank(fingerprints[i]) || !directions.add(request.direction) ||
                request.recordId != requests[0].recordId || (i > 0 && ctx.scopeId != originals[0].scopeId)) {
                throw new TradeFxException('Review the two sides of the same line before saving.');
            }
            originals.add(ctx);
            rates.add(FcosCompanyFxRateService.forValuationDate(request.currencyCode, pricingDate));
        }
        Id scopeId = originals[0].scopeId;
        List<SObject> locked = Database.query('SELECT Id FROM ' + scopeId.getSObjectType().getDescribe().getName() + ' WHERE Id = :scopeId FOR UPDATE');
        if (locked.size() != 1) throw new TradeFxException('The trading side parent is unavailable.');
        List<V2Plan> plans = new List<V2Plan>();
        for (Integer i = 0; i < requests.size(); i++) {
            Context ctx = v2Context(requests[i]);
            if (ctx.key != originals[i].key || ctx.v2EditRootId != originals[i].v2EditRootId ||
                pricingDate != FcosTradeValuation.hongKongDate(System.now())) {
                throw new TradeFxException('The trading scope or Hong Kong pricing date changed. Review again.');
            }
            V2Plan plan = prepareV2(ctx, requests[i], pricingDate, rates[i], true);
            if (!fingerprints[i].equals(plan.review.fingerprint)) {
                throw new TradeFxException('The trading side, prices or approved rate changed. Review again.');
            }
            plans.add(plan);
        }
        List<Id> saved = new List<Id>();
        Savepoint bothSides = plans.size() > 1 ? Database.setSavepoint() : null;
        try {
            for (Integer i = 0; i < plans.size(); i++) {
                plans[i].triggerSideIds.addAll(saved);
                saved.add(persistV2(plans[i], requests[i]));
            }
            return saved;
        } catch (Exception failure) {
            if (bothSides != null) Database.rollback(bothSides);
            throw failure;
        }
    }

    private static Context v2Context(V2PricingRequest proposed) {
        if (!v2EntryAllowed()) {
            throw new TradeFxException('V2 pricing requires valuation support, entry enablement and FX Entry access.');
        }
        if (proposed == null || proposed.recordId == null || proposed.nativePricesById == null) {
            throw new TradeFxException('The v2 trading side and its complete reviewed prices are required.');
        }
        Context ctx = context(proposed.recordId, proposed.direction, true);
        if (ctx.formulaPrice || ('HKD'.equals(proposed.currencyCode) && !hongKong(ctx.portName, ctx.portCountry))) {
            throw new TradeFxException('V2 requires fixed prices. HKD remains limited to Hong Kong deliveries.');
        }
        if (!canEditV2Root(ctx)) {
            throw new TradeFxException('You need edit access to the trading side sharing parent.');
        }
        return ctx;
    }

    private static Fcos_Trading_FX_Setting__c v2EntrySettings() {
        return v2EntrySettingsOverride == null ? Fcos_Trading_FX_Setting__c.getOrgDefaults() : v2EntrySettingsOverride;
    }

    public static Boolean v2SupportEnabled() {
        Fcos_Trading_FX_Setting__c configuration = v2EntrySettings();
        return configuration != null && configuration.Valuation_V2_Enabled__c == true;
    }

    public static Boolean v2EntryAllowed() {
        Fcos_Trading_FX_Setting__c configuration = v2EntrySettings();
        return configuration != null && configuration.Valuation_V2_Enabled__c == true
            && configuration.Valuation_V2_Entry_Enabled__c == true && FeatureManagement.checkPermission('Fcos_Trading_FX_Entry');
    }

    public static V2PricingScope describeV2PricingScope(Id recordId, String direction) {
        V2PricingScope result = new V2PricingScope();
        if (!v2SupportEnabled() || !FeatureManagement.checkPermission('Fcos_Trading_FX_Entry')) return result;
        if (recordId == null || !recordId.getSObjectType().getDescribe(SObjectDescribeOptions.DEFERRED).isAccessible()) {
            throw new TradeFxException('The trading record is unavailable.');
        }
        Context ctx = context(recordId, direction, true);
        List<SObject> rows = sideRows(ctx);
        Map<Id,SObject> exactRows = new Map<Id,SObject>(rows);
        if (!exactRows.containsKey(recordId)) throw new TradeFxException('The trading record is unavailable.');
        Trade_Currency_Side__c side = FcosTradeEvidenceStore.lineageTargets(new Set<String>{ctx.key}).get(ctx.key);
        requireReadableV2Side(ctx, side);
        Map<Id,SObject> supplements = v2Supplements(ctx, rows, false);
        if (!exactRows.keySet().equals(supplements.keySet())) throw new TradeFxException('The trading side changed. Refresh the review.');

        result.supported = true;
        result.confirmedV2 = side != null && side.FX_Native_Currency__c != null;
        result.amendmentRequired = side != null && side.Confirmed_At__c != null && !result.confirmedV2;
        result.nativeCurrencyCode = result.confirmedV2 ? side.FX_Native_Currency__c : 'USD';
        result.valuationDate = result.confirmedV2 ? side.FX_Valuation_Date__c : null;
        Boolean editable = v2EntryAllowed() && !result.confirmedV2 && !ctx.formulaPrice && hasEditableV2Predecessor(ctx, side, rows);
        for (SObject row : rows) {
            if (!row.getSObjectType().getDescribe(SObjectDescribeOptions.DEFERRED).isAccessible()) {
                throw new TradeFxException('The complete trading side is unavailable.');
            }
            SObject supplement = supplements.get(row.Id);
            result.rows.add(describeV2ScopeRow(ctx, side, row, supplement, result.confirmedV2));
            if (editable) editable = isEditableV2ScopeRow(side, ctx, row, supplement);
        }
        if (editable) editable = canEditV2Root(ctx) && canEditV2Lines(ctx, exactRows.keySet());
        result.entryAllowed = editable;
        if (editable) {
            result.allowedCurrencies.addAll(new List<String>{'USD', 'EUR'});
            if (hongKong(ctx.portName, ctx.portCountry)) result.allowedCurrencies.add('HKD');
        }
        return result;
    }

    private static Boolean canEditV2Root(Context ctx) {
        if (ctx.v2EditRootId == null) return false;
        Set<Id> roots = new Set<Id>{ctx.v2EditRootId};
        if (ctx.scopeType == 'Offer') roots.add(ctx.scopeId);
        return canEditV2Records(roots);
    }

    private static Boolean canEditV2Lines(Context ctx, Set<Id> rowIds) {
        // STEM and its rows inherit sharing from the buyer Account. FX Entry
        // grants a scoped managed update, while native STEM CRUD stays read-only.
        if (ctx.scopeType == 'STEM') return true;
        return canEditV2Records(rowIds);
    }

    private static Boolean canEditV2Records(Set<Id> ids) {
        Set<Id> remaining = new Set<Id>(ids);
        Set<Schema.SObjectType> checkedTypes = new Set<Schema.SObjectType>();
        for (Id recordId : remaining) {
            Schema.SObjectType typeToken = recordId.getSObjectType();
            if (checkedTypes.add(typeToken) && !typeToken.getDescribe(SObjectDescribeOptions.DEFERRED).isUpdateable()) return false;
        }

        // UserRecordAccess accepts a maximum of 200 IDs per read.
        Id actor = UserInfo.getUserId();
        List<Id> targets = new List<Id>(remaining);
        for (Integer offset = 0; offset < targets.size(); offset += 200) {
            List<Id> batch = new List<Id>();
            for (Integer i = offset; i < Math.min(offset + 200, targets.size()); i++) batch.add(targets[i]);
            Integer needed = batch.size();
            for (UserRecordAccess access : [SELECT RecordId, HasEditAccess FROM UserRecordAccess
                WHERE UserId=:actor AND RecordId IN :batch]) {
                if (access.HasEditAccess && remaining.remove(access.RecordId)) needed--;
            }
            if (needed != 0) return false;
        }
        return remaining.isEmpty();
    }

    private static void requireReadableV2Side(Context ctx, Trade_Currency_Side__c side) {
        if (side == null) return;
        if (!ctx.key.equals(side.External_Key__c) || !String.valueOf(ctx.scopeId).equals(side.Scope_Id__c)
            || !ctx.scopeType.equals(side.Scope_Type__c) || !ctx.direction.equals(side.Direction__c)
            || ctx.partyId != side.Party__c || ctx.portId != side.Port__c) {
            throw new TradeFxException('The complete trading side is unavailable.');
        }
        if ((side.FX_Native_Currency__c != null || side.FX_Valuation_Date__c != null)
            && (side.FX_Native_Currency__c == null || side.FX_Valuation_Date__c == null || side.Confirmed_At__c == null)) {
            throw new TradeFxException('The saved v2 trading evidence is incomplete.');
        }
        if (side.FX_Native_Currency__c != null && side.Currency__c != 'USD') {
            throw new TradeFxException('The saved v2 trading evidence has an invalid accounting currency.');
        }
    }

    private static Boolean hasEditableV2Predecessor(Context ctx, Trade_Currency_Side__c side, List<SObject> rows) {
        if (side == null) return true;
        if (side.Currency__c != 'USD' || side.FX_Rate__c != null || side.FX_Revision__c != null || side.FX_Effective_At__c != null) return false;
        if (side.Confirmed_At__c == null) return String.isBlank(side.Review_Fingerprint__c);
        return FeatureManagement.checkPermission('Fcos_Trading_FX_Amend')
            && fingerprint(ctx, side, null, rows).equals(side.Review_Fingerprint__c);
    }

    private static Boolean isEditableV2ScopeRow(Trade_Currency_Side__c side, Context ctx, SObject row, SObject supplement) {
        Map<String,Object> terms = supplement.getPopulatedFieldsAsMap();
        String lineage = ctx.direction == 'Buy' ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Buyer_Invoice__c';
        if (isInvoiced(row, ctx.direction) || terms.get(lineage) != null || terms.get('Master_Contract_Source__c') == true
            || FcosTradeCurrencyGuard.hasV2NativePrices(supplement, ctx.direction)) return false;
        String p = prefix(ctx.direction);
        if (row.get(p + 'HKD_Unit_Price__c') != null || row.get(p + 'HKD_Minimum__c') != null || row.get(p + 'HKD_Lumpsum__c') != null) return false;
        try {
            requireUsdBackedRow(side, row, p);
            return true;
        } catch (TradeFxException refused) {
            return false;
        }
    }

    private static V2ScopeRow describeV2ScopeRow(Context ctx, Trade_Currency_Side__c side, SObject row, SObject supplement,
        Boolean marked) {
        String p = prefix(ctx.direction);
        Map<String,String> charges = v2ChargeFields(row.getSObjectType().getDescribe().getName(), ctx.direction);
        Map<String,Object> terms = supplement.getPopulatedFieldsAsMap();
        if (marked && (row.get(p + 'Currency__c') != 'USD' || row.get(p + 'FX_Side__c') != side.Id
            || row.get(p + 'FX_Confirmed_At__c') != side.Confirmed_At__c
            || !FcosTradeCurrencyGuard.hasV2NativePrices(supplement, ctx.direction))) {
            throw new TradeFxException('The saved v2 trading evidence is incomplete.');
        }
        V2ScopeRow output = new V2ScopeRow();
        output.rowId = row.Id;
        output.objectName = row.getSObjectType().getDescribe().getName();
        output.fixedCharge = terms.get('Fixed__c') == true;
        output.supportsCharges = !charges.isEmpty();
        output.usdUnitPrice = v2DecimalText(usdUnitPrice(row, ctx.direction, priceField(row, ctx.direction)));
        output.usdMinimum = charges.isEmpty() ? null : v2DecimalText((Decimal)row.get(charges.get('Minimum')));
        output.usdLumpSum = charges.isEmpty() ? null : v2DecimalText((Decimal)row.get(charges.get('Lumpsum')));
        output.unitPrice = marked ? v2DecimalText((Decimal)terms.get(p + 'Native_Unit_Price__c')) : output.usdUnitPrice;
        output.minimum = marked ? v2DecimalText((Decimal)terms.get(p + 'Native_Minimum__c')) : output.usdMinimum;
        output.lumpSum = marked ? v2DecimalText((Decimal)terms.get(p + 'Native_Lumpsum__c')) : output.usdLumpSum;
        return output;
    }

    private static String v2DecimalText(Decimal value) {
        return value == null ? null : value.stripTrailingZeros().toPlainString();
    }

    private static V2Plan prepareV2(Context ctx, V2PricingRequest proposed, Date confirmationDate,
        FcosTradeValuation.ApprovedRate approval, Boolean lockRows) {
        V2Plan plan = new V2Plan();
        plan.ctx = ctx;
        plan.previous = side(ctx, lockRows);
        requireV2Predecessor(plan.previous, proposed.amendmentReason);
        plan.rows = sideRows(ctx);
        Map<Id,SObject> supplements = v2Supplements(ctx, plan.rows, lockRows);
        if (lockRows) {
            // Re-read original financial inputs after locking the exact row set.
            plan.rows = sideRows(ctx);
        }
        Set<Id> rowIds = new Map<Id,SObject>(plan.rows).keySet();
        if (!rowIds.contains(proposed.recordId) || !rowIds.equals(proposed.nativePricesById.keySet()) || !rowIds.equals(supplements.keySet())) {
            throw new TradeFxException('Review every row in this trading side again.');
        }
        if (!canEditV2Lines(ctx, rowIds)) throw new TradeFxException('You need edit access to the complete trading side.');
        for (SObject row : plan.rows) {
            if (!row.getSObjectType().getDescribe(SObjectDescribeOptions.DEFERRED).isAccessible()) {
                throw new TradeFxException('The complete trading side is unavailable.');
            }
        }
        String originalFingerprint = fingerprint(ctx, plan.previous, null, plan.rows);
        Boolean preserveUsd = plan.previous != null && plan.previous.Confirmed_At__c != null;
        if (preserveUsd && !originalFingerprint.equals(plan.previous.Review_Fingerprint__c)) {
            throw new TradeFxException('The existing USD side must be current and confirmed before v2 review.');
        }
        plan.review.confirmationDate = confirmationDate;
        plan.review.approvedRate = approval;
        List<Object> inputs = new List<Object>{'trade-side-v2', ctx.key, ctx.v2EditRootId, plan.previous == null ? null : plan.previous.Id,
            plan.previous == null ? null : plan.previous.Version__c, originalFingerprint, proposed.currencyCode,
            confirmationDate, preserveUsd ? proposed.amendmentReason.trim() : null};
        inputs.add(approval == null ? null : new List<Object>{approval.pair, approval.rateId, approval.rate,
            approval.effectiveFrom, approval.effectiveTo});
        for (SObject row : plan.rows) {
            SObject supplement = supplements.get(row.Id);
            FcosTradeSideValuation.Prices prices = proposed.nativePricesById.get(row.Id);
            validateV2Row(plan, row, supplement, prices, proposed.currencyCode);
            FcosTradeSideValuation.Prices projected = FcosTradeSideValuation.project(prices, proposed.currencyCode, confirmationDate, approval);
            if (preserveUsd) requireEquivalentUsd(row, ctx.direction, projected);
            plan.review.usdPricesById.put(row.Id, projected);
            inputs.add(new List<Object>{row.Id, prices.unitPrice == null ? null : prices.unitPrice.setScale(8),
                prices.minimum == null ? null : prices.minimum.setScale(6), prices.lumpSum == null ? null : prices.lumpSum.setScale(6)});
        }
        plan.review.fingerprint = EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(inputs))));
        return plan;
    }

    private static void requireV2Predecessor(Trade_Currency_Side__c previous, String reason) {
        if (previous == null) return;
        if (previous.Currency__c != 'USD' || previous.FX_Rate__c != null
            || previous.FX_Revision__c != null || previous.FX_Effective_At__c != null) {
            throw new TradeFxException('V2 requires an ordinary USD-backed side. Retain existing native evidence.');
        }
        if (previous.Confirmed_At__c != null) {
            if (String.isBlank(reason) || reason.trim().length() < 5 || reason.trim().length() > 255
                || !FeatureManagement.checkPermission('Fcos_Trading_FX_Amend')) {
                throw new TradeFxException('Replacing confirmed USD evidence requires amendment permission and a specific reason.');
            }
        } else if (!String.isBlank(previous.Review_Fingerprint__c)) {
            throw new TradeFxException('The existing side has conflicting confirmation evidence.');
        }
    }

    private static void requireEquivalentUsd(SObject row, String direction, FcosTradeSideValuation.Prices projected) {
        Map<String,String> charges = v2ChargeFields(row.getSObjectType().getDescribe().getName(), direction);
        Decimal equivalentUnit = projected.unitPrice == null ? 0 : projected.unitPrice;
        if (equivalentUnit != usdUnitPrice(row, direction, priceField(row, direction))
            || (!charges.isEmpty() && (projected.minimum != (Decimal)row.get(charges.get('Minimum'))
                || projected.lumpSum != (Decimal)row.get(charges.get('Lumpsum'))))) {
            throw new TradeFxException('V2 conversion must preserve the confirmed per-line USD values.');
        }
    }

    private static Map<Id,SObject> v2Supplements(Context ctx, List<SObject> rows, Boolean lockRows) {
        Map<String,Set<Id>> byType = new Map<String,Set<Id>>();
        for (SObject row : rows) {
            String name = row.getSObjectType().getDescribe().getName();
            if (!byType.containsKey(name)) byType.put(name, new Set<Id>());
            byType.get(name).add(row.Id);
        }
        List<String> objectNames = new List<String>(byType.keySet());
        objectNames.sort();
        String p = prefix(ctx.direction);
        String opposite = ctx.direction == 'Buy' ? 'Sell' : 'Buy';
        Map<Id,SObject> result = new Map<Id,SObject>();
        for (String name : objectNames) {
            List<String> selected = new List<String>{'Id', p + 'Native_Unit_Price__c'};
            if (v2ChargeFields(name, ctx.direction).size() > 0) {
                selected.addAll(new List<String>{p + 'Native_Minimum__c', p + 'Native_Lumpsum__c'});
            }
            if (name != 'Supplier_Bid__c' && name != 'Supplier_Bid_Extra_Cost__c') selected.add(opposite + '_FX_Side__c');
            if (name.startsWith('STEM_')) {
                selected.add('Master_Contract_Source__c');
                selected.add(ctx.direction == 'Buy' ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Buyer_Invoice__c');
            }
            if (name == 'STEM_Extra_Cost__c' || name == 'Supplier_Bid_Extra_Cost__c') selected.add('Fixed__c');
            Set<Id> ids = byType.get(name);
            String soql = 'SELECT ' + String.join(selected, ',') + ' FROM ' + name + ' WHERE Id IN :ids';
            for (SObject row : Database.query(soql + (lockRows ? ' FOR UPDATE' : ''))) result.put(row.Id, row);
        }
        return result;
    }

    private static Map<String,String> v2ChargeFields(String objectName, String direction) {
        if (objectName == 'Supplier_Bid_Extra_Cost__c') {
            return new Map<String,String>{'Minimum'=>'Minimum__c', 'Lumpsum'=>'Lumpsum_Cost__c'};
        }
        if (objectName == 'QuoteLineItem' || objectName == 'STEM_Extra_Cost__c') {
            String lumpField = objectName == 'QuoteLineItem' ? 'Lumpsum_' + direction + '_At__c'
                : direction == 'Buy' ? 'Lumpsum_Cost__c' : 'Lumpsum_Price__c';
            return new Map<String,String>{'Minimum'=>'Minimum_' + direction + '_At__c', 'Lumpsum'=>lumpField};
        }
        return new Map<String,String>();
    }

    private static void validateV2Row(V2Plan plan, SObject row, SObject supplement,
        FcosTradeSideValuation.Prices prices, String currencyCode) {
        String direction = plan.ctx.direction;
        String p = prefix(direction);
        String objectName = row.getSObjectType().getDescribe().getName();
        Map<String,Object> ownTerms = supplement.getPopulatedFieldsAsMap();
        String lineage = direction == 'Buy' ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Buyer_Invoice__c';
        if (isInvoiced(row, direction) || ownTerms.get(lineage) != null) {
            throw new TradeFxException('Use the credit and reissue workflow for invoiced lines.');
        }
        if (ownTerms.get('Master_Contract_Source__c') == true) {
            throw new TradeFxException('Formula-linked fuel and charges remain in USD.');
        }
        requireUsdBackedRow(plan.previous, row, p);
        for (String term : new List<String>{'Unit_Price', 'Minimum', 'Lumpsum'}) {
            if (ownTerms.get(p + 'Native_' + term + '__c') != null || row.get(p + 'HKD_' + term + '__c') != null) {
                throw new TradeFxException('Retain existing native line evidence.');
            }
        }
        Boolean fixedCharge = ownTerms.get('Fixed__c') == true;
        if (prices == null || (fixedCharge ? prices.lumpSum == null : prices.unitPrice == null)) {
            throw new TradeFxException('Review the required native price for each row.');
        }
        if (v2ChargeFields(objectName, direction).isEmpty() && (prices.minimum != null || prices.lumpSum != null)) {
            throw new TradeFxException('This row supports a native unit price only.');
        }
        if ('HKD'.equals(currencyCode) && ((prices.minimum != null && prices.minimum < 0) || (prices.lumpSum != null && prices.lumpSum < 0))) {
            throw new TradeFxException('HKD values must be non-negative.');
        }
        Id opposite = (Id)ownTerms.get((direction == 'Buy' ? 'Sell' : 'Buy') + '_FX_Side__c');
        if (opposite != null) plan.triggerSideIds.add(opposite);
    }

    private static void requireUsdBackedRow(Trade_Currency_Side__c previous, SObject row, String p) {
        Id linkedSide = (Id)row.get(p + 'FX_Side__c');
        Datetime confirmedAt = (Datetime)row.get(p + 'FX_Confirmed_At__c');
        String legacyCurrency = (String)row.get(p + 'Currency__c');
        Boolean usdBacked = 'USD'.equals(legacyCurrency) || (confirmedAt == null && String.isBlank(legacyCurrency));
        if (!usdBacked || row.get(p + 'FX_Rate__c') != null || row.get(p + 'FX_Revision__c') != null
            || (previous == null && linkedSide != null) || (previous != null && linkedSide != null && linkedSide != previous.Id)
            || (previous == null && confirmedAt != null)
            || (previous != null && (confirmedAt != previous.Confirmed_At__c || (confirmedAt != null && linkedSide != previous.Id)))) {
            throw new TradeFxException('Every line must use this ordinary USD-backed side before v2 review.');
        }
    }

    private static Id persistV2(V2Plan plan, V2PricingRequest proposed) {
        Context ctx = plan.ctx;
        Datetime confirmedAt = System.now();
        if (FcosTradeValuation.hongKongDate(confirmedAt) != plan.review.confirmationDate) {
            throw new TradeFxException('The Hong Kong confirmation date changed. Review again.');
        }
        FcosTradeValuation.ApprovedRate approval = plan.review.approvedRate;
        Boolean preserveUsd = plan.previous != null && plan.previous.Confirmed_At__c != null;
        Trade_Currency_Side__c confirmed = new Trade_Currency_Side__c(External_Key__c=ctx.key,
            Scope_Id__c=String.valueOf(ctx.scopeId), Scope_Type__c=ctx.scopeType, Party__c=ctx.partyId, Port__c=ctx.portId,
            Direction__c=ctx.direction, Currency__c='USD', FX_Native_Currency__c=proposed.currencyCode,
            FX_Valuation_Date__c=plan.review.confirmationDate, FX_Rate__c=approval == null ? null : approval.rate,
            FX_Revision__c=approval == null ? null : approval.rateId, Confirmed_At__c=confirmedAt,
            Review_Fingerprint__c=plan.review.fingerprint, Version__c=plan.previous == null ? 1 : plan.previous.Version__c + 1,
            Source_Side__c=plan.previous == null ? null : plan.previous.Id,
            Amendment_Reason__c=preserveUsd ? proposed.amendmentReason.trim() : null);
        Savepoint checkpoint = Database.setSavepoint();
        managedWrite = true;
        v2WriteContext = ctx;
        v2WriteRows = new Map<Id,SObject>(plan.rows).keySet();
        v2TriggerSideIds = plan.triggerSideIds.clone();
        try {
            if (plan.previous != null) {
                FcosTradeEvidenceStore.updateSide(new Trade_Currency_Side__c(Id=plan.previous.Id,
                    External_Key__c=ctx.key + ':v' + String.valueOf(plan.previous.Version__c)));
            }
            FcosTradeEvidenceStore.insertSides(new List<Trade_Currency_Side__c>{confirmed});
            v2TriggerSideIds.add(confirmed.Id);
            List<SObject> changes = new List<SObject>();
            for (SObject row : plan.rows) {
                changes.add(v2RowChange(row, confirmed, proposed.nativePricesById.get(row.Id),
                    preserveUsd ? null : plan.review.usdPricesById.get(row.Id)));
            }
            Database.update(changes, true, AccessLevel.SYSTEM_MODE);
            if (ctx.direction == 'Sell' && ctx.scopeType == 'STEM') {
                Database.update(new STEM__c(Id=ctx.scopeId, Sell_Currency__c='USD', Sell_FX_Side__c=confirmed.Id), true, AccessLevel.SYSTEM_MODE);
            } else if (ctx.direction == 'Sell' && ctx.scopeType == 'Offer') {
                Database.update(new Quote(Id=ctx.scopeId, Sell_Currency__c='USD', Sell_FX_Side__c=confirmed.Id), true, AccessLevel.SYSTEM_MODE);
            }
            return confirmed.Id;
        } catch (Exception error) {
            Database.rollback(checkpoint);
            throw error;
        } finally {
            managedWrite = false;
            v2WriteContext = null;
            v2WriteRows = null;
            v2TriggerSideIds = null;
        }
    }

    private static SObject v2RowChange(SObject previous, Trade_Currency_Side__c confirmed,
        FcosTradeSideValuation.Prices nativePrices, FcosTradeSideValuation.Prices usdPrices) {
        String direction = confirmed.Direction__c;
        String p = prefix(direction);
        SObject row = previous.getSObjectType().newSObject(previous.Id);
        setUsdPrincipal(row);
        row.put(p + 'Currency__c', 'USD');
        row.put(p + 'Native_Unit_Price__c', nativePrices.unitPrice);
        if (usdPrices != null) {
            row.put(p + 'USD_Unit_Price_Precise__c', usdPrices.unitPrice);
            row.put(priceField(previous, direction), usdPrices.unitPrice == null ? 0 : usdPrices.unitPrice);
        }
        row.put(p + 'FX_Confirmed_At__c', confirmed.Confirmed_At__c);
        row.put(p + 'FX_Side__c', confirmed.Id);
        Map<String,String> charges = v2ChargeFields(previous.getSObjectType().getDescribe().getName(), direction);
        if (!charges.isEmpty()) {
            row.put(p + 'Native_Minimum__c', nativePrices.minimum);
            row.put(p + 'Native_Lumpsum__c', nativePrices.lumpSum);
            if (usdPrices != null) {
                row.put(charges.get('Minimum'), usdPrices.minimum);
                row.put(charges.get('Lumpsum'), usdPrices.lumpSum);
            }
        }
        return row;
    }

    public static Review saveEditorFixture(String fixtureId, Id recordId, String direction, String currencyCode,
        Decimal nativeUnitPrice, String reviewedFingerprint, String reviewedRateId, Boolean confirmSide) {
        FcosCompanyFxRateService.requireDeveeEditorActor();
        Context context = context(recordId, direction);
        FcosCompanyFxRateService.EditorFixtureEnrollment enrollment = FcosCompanyFxRateService.lookupEditorFixture(fixtureId, context);
        FcosCompanyFxRateService.Snapshot rate = FcosCompanyFxRateService.editorFixtureRate(enrollment, context, 'confirmation', reviewedRateId);
        return saveReviewed(recordId, direction, currencyCode, nativeUnitPrice, reviewedFingerprint, rate, confirmSide, null, enrollment);
    }

    public static Review previewEditorFixture(String fixtureId, Id recordId, String direction) {
        FcosCompanyFxRateService.requireDeveeEditorActor();
        Context reviewed = context(recordId, direction);
        FcosCompanyFxRateService.EditorFixtureEnrollment enrollment = FcosCompanyFxRateService.lookupEditorFixture(fixtureId, reviewed);
        FcosCompanyFxRateService.Snapshot rate = FcosCompanyFxRateService.editorFixtureRate(enrollment, reviewed, 'preview', null);
        Context current = context(recordId, direction);
        if (!reviewed.key.equals(current.key)) throw new TradeFxException('The enrolled editor scope changed.');
        return reviewEditorFixtureContext(enrollment, current, rate);
    }

    @TestVisible
    private static Review reviewEditorFixtureContext(FcosCompanyFxRateService.EditorFixtureEnrollment enrollment,
        Context ctx, FcosCompanyFxRateService.Snapshot rate) {
        FcosCompanyFxRateService.assertEditorFixtureContext(enrollment, ctx);
        List<SObject> rows = sideRows(ctx);
        assertEditorFixtureWriteSet(enrollment, rows);
        return reviewContext(ctx, side(ctx, false), rate, rows, true);
    }

    private static Set<Id> assertEditorFixtureWriteSet(FcosCompanyFxRateService.EditorFixtureEnrollment enrollment,
        List<SObject> rows) {
        Set<Id> actual = new Set<Id>();
        for (SObject row : rows) actual.add(row.Id);
        if (!actual.equals(enrollment.recordIds)) throw new TradeFxException('The enrolled editor write set changed.');
        return actual;
    }

    private static void lockEditorFixtureRows(Context ctx, Set<Id> recordIds) {
        if (ctx.scopeType == 'Offer') {
            List<QuoteLineItem> locked = [SELECT Id FROM QuoteLineItem WHERE Id IN :recordIds FOR UPDATE];
            if (locked.size() != recordIds.size()) throw new TradeFxException('The enrolled editor records are no longer available.');
        } else {
            Set<Id> extras = recordIds.clone();
            extras.remove(ctx.scopeId);
            if (!extras.isEmpty()) {
                List<Supplier_Bid_Extra_Cost__c> locked = [SELECT Id FROM Supplier_Bid_Extra_Cost__c WHERE Id IN :extras FOR UPDATE];
                if (locked.size() != extras.size()) throw new TradeFxException('The enrolled editor records are no longer available.');
            }
        }
    }

    @TestVisible
    private static Review saveReviewed(Id recordId, String direction, String currencyCode, Decimal nativeUnitPrice,
        String reviewedFingerprint, FcosCompanyFxRateService.Snapshot currentRate, Boolean confirmSide, String amendmentReason,
        FcosCompanyFxRateService.EditorFixtureEnrollment enrollment) {
        if ((enrollment == null && !FcosCompanyFxRateService.enabled()) || !FeatureManagement.checkPermission('Fcos_Trading_FX_Entry')) throw new TradeFxException('HKD trading entry is not enabled for this user.');
        if (currencyCode != 'USD' && currencyCode != 'HKD') throw new TradeFxException('Choose USD or HKD.');
        if (nativeUnitPrice == null || nativeUnitPrice < 0 || nativeUnitPrice!=nativeUnitPrice.setScale(8,RoundingMode.HALF_UP)) throw new TradeFxException('Enter a non-negative trading price with at most eight decimal places.');
        Context ctx = context(recordId, direction);
        if (currencyCode == 'HKD' && (!hongKong(ctx.portName,ctx.portCountry) || ctx.formulaPrice)) throw new TradeFxException('HKD is available only for fixed-price Hong Kong deliveries.');
        // Serialize all side edits under the same parent, including creation of a previously absent side.
        Id scopeId = ctx.scopeId;
        if (enrollment != null) FcosCompanyFxRateService.assertEditorFixtureContext(enrollment, ctx);
        List<SObject> lockedScope = Database.query('SELECT Id FROM '+scopeId.getSObjectType().getDescribe().getName()+' WHERE Id = :scopeId FOR UPDATE');
        if (enrollment != null) {
            if (lockedScope.size() != 1) throw new TradeFxException('The enrolled editor parent is no longer available.');
            String scopeKey = ctx.key;
            lockEditorFixtureRows(ctx, enrollment.recordIds);
            ctx = context(recordId, direction);
            FcosCompanyFxRateService.assertEditorFixtureContext(enrollment, ctx);
            if (!scopeKey.equals(ctx.key)) throw new TradeFxException('The enrolled editor scope changed.');
        }
        Trade_Currency_Side__c leg = side(ctx, true);
        String reviewedRateId = leg != null && leg.Confirmed_At__c != null ? leg.FX_Revision__c : currentRate == null ? null : currentRate.rateId;
        List<SObject> rows = sideRows(ctx);
        if (String.isBlank(reviewedFingerprint) || fingerprint(ctx,leg,reviewedRateId,rows) != reviewedFingerprint) throw new TradeFxException('Prices, currency, or the company rate changed. Review the side again.');
        if (leg != null && leg.Confirmed_At__c != null && currencyCode != leg.Currency__c && amendmentReason == null) throw new TradeFxException('Changing confirmed currency requires an explicit amendment.');
        if (leg == null) leg = new Trade_Currency_Side__c(External_Key__c=ctx.key,Scope_Id__c=String.valueOf(ctx.scopeId),Scope_Type__c=ctx.scopeType,Party__c=ctx.partyId,Port__c=ctx.portId,Direction__c=direction,Version__c=1);
        Trade_Currency_Side__c previousSide;
        if (amendmentReason != null && leg.Id != null) {
            previousSide=leg;
            leg=new Trade_Currency_Side__c(External_Key__c=ctx.key,Scope_Id__c=String.valueOf(ctx.scopeId),Scope_Type__c=ctx.scopeType,Party__c=ctx.partyId,Port__c=ctx.portId,Direction__c=direction,
                Version__c=previousSide.Version__c+1,Source_Side__c=previousSide.Id,Amendment_Reason__c=amendmentReason);
        }
        Decimal rate = leg.Confirmed_At__c != null ? leg.FX_Rate__c : currentRate == null ? null : currentRate.usdHkdRate;
        if (currencyCode == 'HKD' && (rate == null || rate <= 0)) throw new TradeFxException('The authoritative company rate is unavailable.');
        if (enrollment != null) {
            Set<Id> actualRows = assertEditorFixtureWriteSet(enrollment, rows);
            if (ctx.scopeType == 'Offer') {
                String oppositeDirection = direction == 'Sell' ? 'Buy' : 'Sell';
                String opposite = oppositeDirection + '_';
                List<SObject> otherSides = Database.query('SELECT '+fields(oppositeDirection)+' FROM QuoteLineItem WHERE Id IN :actualRows');
                for (SObject other : otherSides) {
                    if (other.get(opposite+'Currency__c') != 'USD' || other.get(opposite+'FX_Side__c') != null
                        || other.get(opposite+'HKD_Unit_Price__c') != null || other.get(opposite+'HKD_Minimum__c') != null
                        || other.get(opposite+'HKD_Lumpsum__c') != null || other.get(opposite+'FX_Rate__c') != null
                        || other.get(opposite+'FX_Revision__c') != null || other.get(opposite+'FX_Confirmed_At__c') != null) {
                        throw new TradeFxException('The editor fixture requires an unchanged USD opposite side.');
                    }
                }
            }
            FcosCompanyFxRateService.assertEditorFixtureContext(enrollment, ctx);
        }
        String p = prefix(direction);
        for (SObject row : rows) {
            if (isInvoiced(row,direction)) {
                String oldCurrency=(String)row.get(p+'Currency__c');
                Decimal oldNative=oldCurrency=='HKD'?amount(row,p+'HKD_Unit_Price__c'):usdUnitPrice(row,direction,priceField(row,direction));
                if (amendmentReason!=null || oldCurrency!=currencyCode || (row.Id==recordId && oldNative!=nativeUnitPrice))
                    throw new TradeFxException('Use the credit and reissue workflow for invoiced lines.');
            }
            if (currencyCode == 'HKD' && row.getSObjectType() == STEM_Line_Item__c.SObjectType && row.get('Master_Contract_Source__c') == true) throw new TradeFxException('Formula-linked fuel remains in USD.');
        }
        leg.Currency__c = currencyCode;
        if (leg.Confirmed_At__c == null) {
            leg.FX_Rate__c = currencyCode == 'HKD' ? rate : null;
            leg.FX_Revision__c = currencyCode == 'HKD' ? currentRate.rateId : null;
            leg.FX_Effective_At__c = currencyCode == 'HKD' ? currentRate.effectiveAt : null;
        }
        if (confirmSide && leg.Confirmed_At__c == null) leg.Confirmed_At__c = System.now();
        Savepoint fixtureSavepoint = enrollment == null ? null : Database.setSavepoint();
        managedWrite = true;
        if (enrollment != null) {
            fixtureWriteRows = enrollment.recordIds.clone();
            fixtureWriteContext = ctx;
        }
        try {
            if(previousSide != null) { previousSide.External_Key__c=ctx.key+':v'+String.valueOf(previousSide.Version__c); FcosTradeEvidenceStore.updateSide(previousSide); }
            FcosTradeEvidenceStore.saveSide(leg);
            List<SObject> editableRows=new List<SObject>();
            for (SObject row : rows) {
                if (isInvoiced(row,direction)) continue;
                editableRows.add(row);
                String usdField = priceField(row,direction);
                String oldCurrency = (String)row.get(p+'Currency__c');
                Decimal oldRate = (Decimal)row.get(p+'FX_Rate__c');
                Decimal economicUsd = oldCurrency == 'HKD' && oldRate != null && oldRate > 0 ? amount(row,p+'HKD_Unit_Price__c')/oldRate : usdUnitPrice(row,direction,usdField);
                Decimal nativePrice = row.Id == recordId ? nativeUnitPrice : currencyCode == 'HKD' ? (oldCurrency == 'HKD' ? amount(row,p+'HKD_Unit_Price__c') : economicUsd*rate) : economicUsd;
                if (row.getSObjectType() == STEM_Extra_Cost__c.SObjectType || row.getSObjectType()==Supplier_Bid_Extra_Cost__c.SObjectType || row.getSObjectType()==QuoteLineItem.SObjectType) {
                    Map<String,String> extraFields = row.getSObjectType()==Supplier_Bid_Extra_Cost__c.SObjectType ? new Map<String,String>{'Minimum'=>'Minimum__c','Lumpsum'=>'Lumpsum_Cost__c'} : new Map<String,String>{'Minimum' => direction == 'Buy' ? 'Minimum_Buy_At__c' : 'Minimum_Sell_At__c', 'Lumpsum' => row.getSObjectType()==QuoteLineItem.SObjectType ? (direction=='Buy'?'Lumpsum_Buy_At__c':'Lumpsum_Sell_At__c') : direction == 'Buy' ? 'Lumpsum_Cost__c' : 'Lumpsum_Price__c'};
                    for (String kind : extraFields.keySet()) {
                        String usdExtra = extraFields.get(kind), nativeExtra = p+'HKD_'+kind+'__c';
                        Decimal extraUsd = oldCurrency == 'HKD' && oldRate != null && oldRate > 0 ? (row.get(nativeExtra) == null ? null : (Decimal)row.get(nativeExtra)/oldRate) : (Decimal)row.get(usdExtra);
                        Decimal nativeExtraValue=currencyCode == 'HKD' ? (oldCurrency == 'HKD' ? (Decimal)row.get(nativeExtra) : extraUsd == null ? null : extraUsd*rate) : null;
                        row.put(nativeExtra,nativeExtraValue);
                        row.put(usdExtra,currencyCode == 'HKD' && nativeExtraValue != null ? nativeExtraValue/rate : extraUsd);
                    }
                }
                setUsdPrincipal(row);
                row.put(p+'Currency__c',currencyCode);
                row.put(p+'USD_Unit_Price_Precise__c',currencyCode=='USD'?nativePrice.setScale(8,RoundingMode.HALF_UP):null);
                row.put(p+'HKD_Unit_Price__c', currencyCode == 'HKD' ? nativePrice : null);
                row.put(usdField, currencyCode == 'HKD' ? nativePrice/rate : nativePrice);
                row.put(p+'FX_Rate__c',leg.FX_Rate__c); row.put(p+'FX_Revision__c',leg.FX_Revision__c);
                row.put(p+'FX_Confirmed_At__c',leg.Confirmed_At__c); row.put(p+'FX_Side__c',leg.Id);
            }
            if (!editableRows.isEmpty()) update editableRows;
            if (direction=='Sell' && ctx.scopeType=='STEM') update new STEM__c(Id=ctx.scopeId,Sell_Currency__c=currencyCode,Sell_FX_Side__c=leg.Id);
            else if(direction=='Sell' && ctx.scopeType=='Offer') update new Quote(Id=ctx.scopeId,Sell_Currency__c=currencyCode,Sell_FX_Side__c=leg.Id);
            if (confirmSide) {
                leg.Review_Fingerprint__c = fingerprint(ctx,leg,leg.FX_Revision__c);
                FcosTradeEvidenceStore.updateSide(leg);
            }
            if (enrollment != null) {
                Review scoped = review(recordId,direction,currentRate);
                scoped.enabled = true;
                return scoped;
            }
        } catch (Exception error) {
            if (fixtureSavepoint != null) Database.rollback(fixtureSavepoint);
            throw error;
        } finally {
            fixtureWriteRows = null;
            fixtureWriteContext = null;
            managedWrite = false;
        }
        return review(recordId,direction,currentRate);
    }
    private static Boolean isInvoiced(SObject row,String direction) {
        return row.getSObjectType().getDescribe().getName().startsWith('STEM_')
            && row.get(direction=='Buy'?'Supplier_Invoice__c':'Buyer_Invoice__c')!=null;
    }
    // Internal trigger admission only; no Aura/REST exposure and no caller-supplied snapshot API.
    public static Map<String,Trade_Currency_Side__c> persistInheritedSides(List<Trade_Currency_Side__c> sides) {
        Map<String,Trade_Currency_Side__c> persisted=new Map<String,Trade_Currency_Side__c>();
        if (sides==null || sides.isEmpty()) return persisted;
        Boolean previous=managedWrite; managedWrite=true;
        try { FcosTradeEvidenceStore.insertSides(sides); } finally { managedWrite=previous; }
        for(Trade_Currency_Side__c side:sides) persisted.put(side.External_Key__c,side);
        return persisted;
    }

    public static void persistV2InheritedSides(Map<String,Trade_Currency_Side__c> scopedSides) {
        if (scopedSides.isEmpty()) return;
        if (!Trigger.isExecuting || !Trigger.isBefore || !Trigger.isInsert || managedWrite || !v2EntryAllowed()) {
            throw new TradeFxException('V2 lineage entry is unavailable.');
        }
        managedWrite = true;
        v2LineageInsertions = scopedSides;
        try {
            FcosTradeEvidenceStore.insertSides(scopedSides.values());
        } finally {
            managedWrite = false;
            v2LineageInsertions = null;
        }
    }
    public static void setUsdPrincipal(SObject row) {
        Schema.SObjectField currencyField=row.getSObjectType().getDescribe().fields.getMap().get('CurrencyIsoCode');
        // QuoteLineItem inherits its read-only principal currency from Quote.
        // Managed custom records are server-stamped regardless of the caller's FLS.
        if(currencyField!=null && row.getSObjectType()!=QuoteLineItem.SObjectType) row.put('CurrencyIsoCode','USD');
    }
    /**
     * Creation-only proof for an HKD proposal. This re-queries the persisted
     * candidate; the marker is guarded on insert and cannot be revived by a
     * client update. It deliberately does not infer currency from old USD rows.
     */
    public static Boolean isInitialAgentHkdDefault(Id recordId, String direction) {
        if (recordId == null || direction != 'Buy' || recordId.getSObjectType() != STEM_Extra_Cost__c.SObjectType) return false;
        List<STEM_Extra_Cost__c> rows = [
            SELECT Id, STEM__c, Supplier__c, Cancelled__c, Buy_Agent_Currency_Pending__c,
                Buy_Currency__c, Buy_USD_Unit_Price_Precise__c, Buy_HKD_Unit_Price__c,
                Buy_HKD_Minimum__c, Buy_HKD_Lumpsum__c, Buy_FX_Rate__c,
                Buy_FX_Revision__c, Buy_FX_Confirmed_At__c, Buy_FX_Side__c,
                STEM__r.Port__c, STEM__r.Port__r.Name,STEM__r.Port__r.Country__c,
                Supplier__r.Is_Agent__c, Supplier__r.Agency_Fee_Currency__c
            FROM STEM_Extra_Cost__c WHERE Id = :recordId LIMIT 1
        ];
        if (rows.isEmpty()) return false;
        STEM_Extra_Cost__c row = rows[0];
        if (row.Buy_Agent_Currency_Pending__c != true || row.Cancelled__c == true
            || row.STEM__c == null || row.Supplier__c == null || row.STEM__r == null
            || !hongKong(row.STEM__r.Port__r == null ? null : row.STEM__r.Port__r.Name,row.STEM__r.Port__r == null ? null : row.STEM__r.Port__r.Country__c)
            || row.Supplier__r == null || row.Supplier__r.Is_Agent__c != true
            || row.Supplier__r.Agency_Fee_Currency__c != 'HKD'
            || hasInitialBuyEvidence(row)) return false;
        String scopeId = String.valueOf(row.STEM__c);
        Id stemId = row.STEM__c, supplierId = row.Supplier__c;
        if (!FcosTradeEvidenceStore.buySidesForScopes(new Set<String>{scopeId},new Set<Id>{supplierId}).isEmpty()) return false;
        if ([SELECT COUNT() FROM STEM_Line_Item__c
             WHERE STEM__c = :stemId AND Original_Supplier__c = :supplierId
               AND Cancelled__c = false] != 0) return false;
        for (STEM_Extra_Cost__c other : [
            SELECT Id, Buy_Agent_Currency_Pending__c, Buy_Currency__c,
                Buy_HKD_Unit_Price__c, Buy_FX_Rate__c, Buy_FX_Revision__c, Buy_FX_Side__c
            FROM STEM_Extra_Cost__c
            WHERE STEM__c = :stemId AND Supplier__c = :supplierId AND Cancelled__c = false AND Id != :recordId
        ]) {
            if (other.Buy_Agent_Currency_Pending__c != true && !hasValidNativeBuyEvidence(other)) return false;
        }
        return true;
    }
    private static Boolean hasValidNativeBuyEvidence(STEM_Extra_Cost__c row) {
        return row.Buy_Currency__c == 'HKD' && row.Buy_HKD_Unit_Price__c != null
            && row.Buy_FX_Rate__c != null && row.Buy_FX_Rate__c > 0
            && !String.isBlank(row.Buy_FX_Revision__c) && row.Buy_FX_Side__c != null;
    }
    private static Boolean hasInitialBuyEvidence(STEM_Extra_Cost__c row) {
        return row.Buy_Currency__c == 'HKD' || row.Buy_USD_Unit_Price_Precise__c != null
            || row.Buy_HKD_Unit_Price__c != null || row.Buy_HKD_Minimum__c != null
            || row.Buy_HKD_Lumpsum__c != null || row.Buy_FX_Rate__c != null
            || !String.isBlank(row.Buy_FX_Revision__c) || row.Buy_FX_Confirmed_At__c != null
            || row.Buy_FX_Side__c != null;
    }
    public static Boolean isManagedWrite() { return managedWrite; }
    public static Boolean isManagedWriteFor(Id rowId, String direction) {
        if (v2WriteContext != null) return managedWrite && v2WriteRows.contains(rowId) && v2WriteContext.direction.equals(direction);
        return managedWrite && (fixtureWriteRows == null || isEditorFixtureWrite(rowId, direction));
    }
    public static Boolean isManagedV2SideCheck(Id sideId) {
        return managedWrite && v2TriggerSideIds != null && v2TriggerSideIds.contains(sideId);
    }
    public static Boolean isEditorFixtureWrite(Id rowId, String direction) {
        return managedWrite && fixtureWriteRows != null && fixtureWriteRows.contains(rowId)
            && fixtureWriteContext.direction.equals(direction);
    }
    public static Boolean isManagedParentWrite(Id rowId, Boolean deleting, Boolean changedContext) {
        if (v2WriteContext != null) {
            return managedWrite && !deleting && !changedContext && v2WriteContext.scopeId == rowId
                && v2WriteContext.direction == 'Sell' && (v2WriteContext.scopeType == 'Offer' || v2WriteContext.scopeType == 'STEM');
        }
        return managedWrite && (fixtureWriteRows == null || (!deleting && !changedContext && fixtureWriteContext.scopeType == 'Offer'
            && fixtureWriteContext.direction == 'Sell' && fixtureWriteContext.scopeId == rowId));
    }

    public static void teardownEditorFixture(String payload, String signature) {
        // Verify the signed claim and the pinned DEVEE actor before reading the
        // trading record. Fetch enrollment before taking any transaction locks.
        FcosCompanyFxRateService.EditorFixtureTeardownClaim claim =
            FcosCompanyFxRateService.readEditorFixtureTeardownClaim(payload, signature);
        Context ctx = context(claim.recordId, claim.direction);
        FcosCompanyFxRateService.EditorFixtureEnrollment enrollment =
            FcosCompanyFxRateService.lookupEditorFixture(claim.fixtureId, ctx);
        applyEditorFixtureTeardown(enrollment, claim);
    }

    @TestVisible
    private static void applyEditorFixtureTeardown(
        FcosCompanyFxRateService.EditorFixtureEnrollment enrollment, FcosCompanyFxRateService.EditorFixtureTeardownClaim claim
    ) {
        Id recordId = claim.recordId;
        String direction = claim.direction;
        Context ctx = context(recordId, direction);
        FcosCompanyFxRateService.assertEditorFixtureContext(enrollment, ctx);
        Id scopeId = ctx.scopeId;
        String scopeKey = ctx.key;
        List<SObject> parent = Database.query('SELECT Id FROM '+scopeId.getSObjectType().getDescribe().getName()+' WHERE Id = :scopeId FOR UPDATE');
        if (parent.size() != 1) throw new TradeFxException('The enrolled editor parent is no longer available.');
        lockEditorFixtureRows(ctx, enrollment.recordIds);
        ctx = context(recordId, direction);
        FcosCompanyFxRateService.assertEditorFixtureContext(enrollment, ctx);
        if (!scopeKey.equals(ctx.key)) throw new TradeFxException('The enrolled editor scope changed.');
        List<SObject> rows = sideRows(ctx);
        Set<Id> exactRows = assertEditorFixtureWriteSet(enrollment, rows);
        Trade_Currency_Side__c leg = side(ctx, true);
        if (leg == null || leg.Currency__c != 'HKD' || leg.Version__c != 1) {
            throw new TradeFxException('The fixture teardown currency evidence changed.');
        }
        FcosCompanyFxRateService.assertEditorFixtureTeardownClaim(claim, enrollment, ctx, leg.Id,
            fingerprint(ctx, leg, leg.FX_Revision__c, rows));
        String snapshot = prefix(direction);
        for (SObject row : rows) {
            if (row.get(snapshot+'FX_Side__c') != leg.Id || row.get(snapshot+'Currency__c') != 'HKD') {
                throw new TradeFxException('The fixture teardown contains a different side.');
            }
        }
        Savepoint original = Database.setSavepoint();
        fixtureTeardownRows = exactRows;
        fixtureTeardownDirection = direction;
        fixtureTeardownSide = leg.Id;
        try {
            if (ctx.scopeType == 'Offer') {
                delete rows;
            } else {
                List<SObject> extras = new List<SObject>();
                for (SObject row : rows) if (row.Id != scopeId) extras.add(row);
                if (!extras.isEmpty()) delete extras;
                delete parent;
            }
            delete leg;
        } catch (Exception error) {
            Database.rollback(original);
            throw error;
        } finally {
            fixtureTeardownRows = null;
            fixtureTeardownDirection = null;
            fixtureTeardownSide = null;
        }
    }

    public static Boolean isEditorFixtureTeardownRow(Id rowId, String direction, Id sideId) {
        return fixtureTeardownRows != null && fixtureTeardownRows.contains(rowId)
            && fixtureTeardownDirection == direction && fixtureTeardownSide == sideId;
    }

    public static void guardSideMutation(List<Trade_Currency_Side__c> rows, Boolean deleting) {
        for (Trade_Currency_Side__c row : rows) {
            Boolean isV2 = row.FX_Native_Currency__c != null || row.FX_Valuation_Date__c != null;
            if (managedWrite && fixtureWriteRows == null && v2WriteContext == null && v2LineageInsertions == null && !isV2) continue;
            if (!deleting && managedWrite && v2LineageInsertions != null && row.Id == null && isV2
                && matchesV2LineageInsert(row, v2LineageInsertions.get(row.External_Key__c))) continue;
            if (deleting && fixtureTeardownSide != null && fixtureTeardownSide == row.Id) continue;
            if (!deleting && managedWrite && v2WriteContext != null && String.valueOf(v2WriteContext.scopeId).equals(row.Scope_Id__c)
                && v2WriteContext.scopeType.equals(row.Scope_Type__c) && v2WriteContext.direction.equals(row.Direction__c)
                && v2WriteContext.partyId == row.Party__c && v2WriteContext.portId == row.Port__c
                && (v2WriteContext.key.equals(row.External_Key__c)
                    || (v2WriteContext.key + ':v' + String.valueOf(row.Version__c)).equals(row.External_Key__c))) continue;
            if (!deleting && managedWrite && fixtureWriteContext != null && fixtureWriteContext.key.equals(row.External_Key__c)
                && String.valueOf(fixtureWriteContext.scopeId).equals(row.Scope_Id__c)
                && fixtureWriteContext.scopeType.equals(row.Scope_Type__c) && fixtureWriteContext.direction.equals(row.Direction__c)
                && fixtureWriteContext.partyId == row.Party__c && fixtureWriteContext.portId == row.Port__c) continue;
            row.addError('Use the reviewed trading-currency action to amend or confirm this side.');
        }
    }

    private static Boolean matchesV2LineageInsert(Trade_Currency_Side__c row, Trade_Currency_Side__c expected) {
        return expected != null && row.Scope_Id__c == expected.Scope_Id__c && row.Scope_Type__c == expected.Scope_Type__c
            && row.Party__c == expected.Party__c && row.Port__c == expected.Port__c && row.Direction__c == expected.Direction__c
            && row.Currency__c == 'USD' && row.FX_Native_Currency__c == expected.FX_Native_Currency__c
            && row.FX_Valuation_Date__c == expected.FX_Valuation_Date__c && row.FX_Rate__c == expected.FX_Rate__c
            && row.FX_Revision__c == expected.FX_Revision__c && row.Confirmed_At__c == expected.Confirmed_At__c
            && row.Source_Side__c == expected.Source_Side__c && row.Review_Fingerprint__c == expected.Review_Fingerprint__c;
    }
}
