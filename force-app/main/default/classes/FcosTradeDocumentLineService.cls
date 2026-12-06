/** Immutable issued document lines keep original amounts available for credits and audit. */
public with sharing class FcosTradeDocumentLineService {
    private static Boolean managed=false;
    private static final String INVOICE_BASIS = FcosTradeValuation.INVOICE_BASIS;
    private static Map<String, StagedLines> stagedLinesByReview = new Map<String, StagedLines>();
    private static Set<String> approvedV2Inserts = new Set<String>();

    public class LineValuationException extends Exception {}

    private class StagedLines {
        public SObject document;
        public String headerProof;
        public List<Trade_Document_Line__c> lines;
    }

    /**
     * The internal buyer or supplier caller prepares the exact invoice review before locks,
     * then invokes this stage before its existing governed header insert. The caller must
     * insert the header and persist its lines in the same transaction and propagate failures.
     */
    public static void stageV2InvoiceAndLines(SObject document, String reviewedFingerprint) {
        stageV2InvoiceAndLines(document, reviewedFingerprint, null);
    }

    public static void stageV2InvoiceAndLines(SObject document, String reviewedFingerprint, Id linkedProformaId) {
        FcosTradeDocumentValuationV2.Review reviewed = FcosTradeDocumentValuationV2.stagePreparedInvoice(
            document, reviewedFingerprint, linkedProformaId);
        StagedLines staged = new StagedLines();
        staged.document = document;
        staged.headerProof = v2HeaderProof(document);
        staged.lines = projectV2Lines(reviewed);
        stagedLinesByReview.put(reviewedFingerprint, staged);
    }

    /** Accepts only the admitted header from this transaction, never an arbitrary line review. */
    public static Set<Id> persistStagedV2Lines(SObject document) {
        if (document == null || document.Id == null || !FcosTradeDocumentValuationV2.hasEvidence(document)) {
            throw new LineValuationException('Insert the exact staged v2 invoice before persisting its lines.');
        }
        Id documentId = document.Id;
        String fingerprint = (String)document.get('Document_FX_Fingerprint__c');
        StagedLines staged = stagedLinesByReview.get(fingerprint);
        if (staged == null || staged.document !== document || !staged.headerProof.equals(v2HeaderProof(document))) {
            throw new LineValuationException('The admitted invoice differs from the exact staged review.');
        }
        assertV2Header(document, staged.headerProof);
        if (FcosTradeDocumentLineStore.hasEvidenceForAuthorizedDocument(documentId)) {
            throw new LineValuationException('Immutable line evidence already exists for this invoice.');
        }
        String parent = parentField(documentId.getSObjectType());
        Set<Id> independentlyPricedSources = new Set<Id>();
        for (Trade_Document_Line__c line : staged.lines) {
            line.put(parent, documentId);
            approvedV2Inserts.add(v2LineProof(line));
            if (line.Charge_Conversion__c != null) independentlyPricedSources.add(Id.valueOf(line.Source_Record_Id__c));
        }
        stagedLinesByReview.remove(fingerprint);
        try {
            FcosTradeDocumentLineStore.insertForAuthorizedDocument(documentId, staged.lines);
        } finally {
            approvedV2Inserts.clear();
        }
        return independentlyPricedSources;
    }

    private static void assertV2Header(SObject document, String expectedProof) {
        Id documentId = document.Id;
        Boolean supplier = document.getSObjectType() == Supplier_Invoice__c.SObjectType;
        String objectName = supplier ? 'Supplier_Invoice__c' : 'Invoice__c';
        List<SObject> visible = Database.query('SELECT Id FROM ' + objectName + ' WHERE Id = :documentId', AccessLevel.USER_MODE);
        if (visible.size() != 1) throw new LineValuationException('The admitted invoice is unavailable.');
        List<SObject> admitted = Database.query(
            'SELECT Id, STEM__c, Invoice_Date__c, FX_Valuation_Basis__c, FX_Native_Currency__c, FX_Valuation_Date__c,' +
            ' Document_Currency__c, Document_Native_Amount__c, Document_FX_Rate__c, Document_FX_Revision__c, Document_FX_Side__c,' +
            ' Document_FX_Fingerprint__c, Legacy_USD_Charge_Proof__c, Proforma__c, Final_Of_Proforma__c,' + (supplier
                ? 'Supplier__c, Invoice_Amount__c, Original_Supplier_Invoice__c'
                : 'Amount__c, Deprecated__c, Original_Invoice__c') + ', ' + reissueField(supplier) +
            ' FROM ' + objectName + ' WHERE Id = :documentId',
            AccessLevel.SYSTEM_MODE
        );
        if (admitted.size() != 1 || !expectedProof.equals(v2HeaderProof(admitted[0]))) {
            throw new LineValuationException('The admitted invoice differs from the exact staged review.');
        }
    }

    private static String reissueField(Boolean supplier) {
        Schema.SObjectField field = supplier ? Supplier_Invoice__c.Reissue_Of_Supplier_Invoice__c : Invoice__c.Reissue_Of_Invoice__c;
        return field.getDescribe().getName();
    }

    private static String v2HeaderProof(SObject document) {
        Boolean supplier = document.getSObjectType() == Supplier_Invoice__c.SObjectType;
        Map<String, Object> fields = document.getPopulatedFieldsAsMap();
        return digest(new List<Object>{document.getSObjectType().getDescribe().getName(), fields.get('STEM__c'), fields.get('Invoice_Date__c'),
            fields.get('FX_Valuation_Basis__c'), fields.get('FX_Native_Currency__c'), fields.get('FX_Valuation_Date__c'),
            fields.get('Document_Currency__c'),
            scaled((Decimal)fields.get('Document_Native_Amount__c'), 2), scaled((Decimal)fields.get('Document_FX_Rate__c'), 6),
            fields.get('Document_FX_Revision__c'), fields.get('Document_FX_Side__c'), fields.get('Document_FX_Fingerprint__c'),
            fields.get('Legacy_USD_Charge_Proof__c'), fields.get('Proforma__c') == true, fields.get('Final_Of_Proforma__c'), !supplier && fields.get('Deprecated__c') == true,
            fields.get(supplier ? 'Original_Supplier_Invoice__c' : 'Original_Invoice__c'),
            fields.get(reissueField(supplier)),
            supplier ? fields.get('Supplier__c') : null, scaled((Decimal)fields.get(supplier ? 'Invoice_Amount__c' : 'Amount__c'), 2)});
    }

    @TestVisible private static List<Trade_Document_Line__c> projectV2Lines(FcosTradeDocumentValuationV2.Review reviewed) {
        if (reviewed == null || reviewed.lines == null || reviewed.lines.isEmpty() || reviewed.lockedUsdTotal == null
            || (!'Buy'.equals(reviewed.direction) && !'Sell'.equals(reviewed.direction))) {
            throw new LineValuationException('The complete reviewed invoice line evidence is required.');
        }

        List<Trade_Document_Line__c> snapshots = new List<Trade_Document_Line__c>();
        List<Id> sourceOrder = new List<Id>();
        Set<Id> sources = new Set<Id>();
        Decimal exactNative = 0;
        Decimal storedNative = 0;
        Decimal cumulativeUsd = 0;
        for (FcosTradeDocumentService.Line line : reviewed.lines) {
            if (line == null || line.id == null || !sources.add(line.id) || line.nativeAmount == null || line.originalLineId != null
                || (line.id.getSObjectType() != STEM_Line_Item__c.SObjectType && line.id.getSObjectType() != STEM_Extra_Cost__c.SObjectType)) {
                throw new LineValuationException('Each native amount must belong to one unique new invoice line.');
            }
            sourceOrder.add(line.id);
            exactNative += line.nativeAmount;
            Decimal scaledNative = scaled(line.nativeAmount, 6);
            storedNative += scaledNative;
            Decimal nextUsd = FcosTradeValuation.invoice(reviewed.nativeCurrency, exactNative, reviewed.invoiceDate,
                reviewed.approvedRate).accountingUsd;
            FcosTradeValuation.ApprovedRate approval = reviewed.approvedRate;
            snapshots.add(new Trade_Document_Line__c(Source_Record_Id__c=String.valueOf(line.id), Description__c=line.name, Unit__c=line.unit,
                Quantity__c=line.quantity, Native_Unit_Price__c=line.nativeUnitPrice, Native_Amount__c=scaledNative,
                Pricing_Mode__c=line.pricingMode, Native_Minimum__c=line.nativeMinimum, Native_Lumpsum__c=line.nativeLumpsum,
                Charge_Conversion__c=line.chargeConversionEvidence,
                Accounting_USD__c=nextUsd - cumulativeUsd, Currency__c='USD', FX_Valuation_Basis__c=INVOICE_BASIS,
                FX_Native_Currency__c=reviewed.nativeCurrency, FX_Valuation_Date__c=reviewed.invoiceDate,
                FX_Rate__c=approval == null ? null : approval.rate, FX_Revision__c=approval == null ? null : approval.rateId));
            cumulativeUsd = nextUsd;
        }
        List<Id> canonicalOrder = sourceOrder.clone();
        canonicalOrder.sort();
        if (!canonicalOrder.equals(sourceOrder) || scaled(exactNative, 2) != reviewed.nativeTotal
            || scaled(storedNative, 2) != reviewed.nativeTotal || cumulativeUsd != reviewed.lockedUsdTotal) {
            throw new LineValuationException('The exact review order and immutable line totals must reconcile with the invoice header.');
        }
        return snapshots;
    }

    private static Decimal scaled(Decimal amount, Integer scale) {
        return amount == null ? null : amount.setScale(scale, RoundingMode.HALF_UP);
    }

    private static String digest(List<Object> value) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(value))));
    }

    private static String v2LineProof(Trade_Document_Line__c line) {
        return digest(new List<Object>{line.Buyer_Invoice__c, line.Supplier_Invoice__c, line.Nomination__c, line.Original_Line__c,
            line.Source_Record_Id__c, line.Description__c, line.Unit__c, scaled(line.Quantity__c, 6),
            scaled(line.Native_Unit_Price__c, 8), scaled(line.Native_Amount__c, 6), line.Pricing_Mode__c,
            scaled(line.Native_Minimum__c, 8), scaled(line.Native_Lumpsum__c, 8), scaled(line.Accounting_USD__c, 6),
            line.Currency__c, line.FX_Valuation_Basis__c, line.FX_Native_Currency__c, line.FX_Valuation_Date__c,
            scaled(line.FX_Rate__c, 6), line.FX_Revision__c, line.Charge_Conversion__c});
    }

    /** The numeric amount is a six-decimal projection, not the final-rounding input. */
    public static Decimal nativeAmount(Trade_Document_Line__c line) {
        if(line==null || line.Native_Amount__c==null) throw new AuraHandledException('The immutable native line amount is required.');
        if (line.Pricing_Mode__c == 'ConvertedCharge') return verifiedConvertedAmount(line);
        if(line.Currency__c!='HKD') return line.Native_Amount__c;
        Decimal exactAmount;
        if(line.Pricing_Mode__c=='Unit') {
            if(line.Quantity__c==null || line.Native_Unit_Price__c==null)
                throw new AuraHandledException('The immutable quantity and agreed native unit price are required.');
            exactAmount=line.Quantity__c*line.Native_Unit_Price__c;
        } else if(line.Pricing_Mode__c=='Minimum') exactAmount=line.Native_Minimum__c;
        else if(line.Pricing_Mode__c=='Lumpsum') exactAmount=line.Native_Lumpsum__c;
        else if(line.Pricing_Mode__c=='Excluded') exactAmount=0;
        else throw new AuraHandledException('The immutable native pricing basis is required.');
        if(exactAmount==null || exactAmount.setScale(6,RoundingMode.HALF_UP)!=line.Native_Amount__c.setScale(6,RoundingMode.HALF_UP))
            throw new AuraHandledException('The saved native amount does not match its immutable pricing inputs.');
        return exactAmount;
    }
    private static Decimal verifiedConvertedAmount(Trade_Document_Line__c line) {
        if (String.isBlank(line.Charge_Conversion__c)) {
            throw new LineValuationException('Immutable charge conversion evidence is required.');
        }
        FcosTradeChargeInvoiceFx.Result saved = (FcosTradeChargeInvoiceFx.Result)JSON.deserialize(
            line.Charge_Conversion__c, FcosTradeChargeInvoiceFx.Result.class
        );
        if (saved == null || saved.pending != false || saved.settlementCurrency != line.FX_Native_Currency__c
            || saved.invoiceDate != line.FX_Valuation_Date__c
            || saved.basis != FcosTradeValuation.INVOICE_BASIS || saved.settlementAmount != line.Native_Amount__c) {
            throw new LineValuationException('The charge conversion does not match the saved invoice line.');
        }
        FcosTradeChargeInvoiceFx.Result verified = FcosTradeChargeInvoiceFx.convert(
            saved.sourceCurrency, saved.sourceAmount, saved.settlementCurrency,
            saved.invoiceDate, saved.sourceRate, saved.settlementRate
        );
        if (verified.pending || verified.settlementAmount != line.Native_Amount__c) {
            throw new LineValuationException('The saved rates do not reproduce the converted charge.');
        }
        return line.Native_Amount__c;
    }

    public static void persist(SObject document,FcosTradeDocumentService.DocumentReview review) {
        if (FcosTradeDocumentValuationV2.hasEvidence(document)) {
            throw new LineValuationException('Use the staged invoice-date workflow to persist these lines.');
        }
        if(document.Id==null || review==null || (review.currencyCode!='HKD' && !FcosTradeDocumentService.isManagedDocument(document))) return;
        Id documentId=document.Id;
        if(FcosTradeDocumentLineStore.hasEvidenceForAuthorizedDocument(documentId)) return;
        String parent=parentField(document.getSObjectType());
        List<Trade_Document_Line__c> lines=new List<Trade_Document_Line__c>();
        for(FcosTradeDocumentService.Line line:review.lines) {
            Trade_Document_Line__c snapshot=new Trade_Document_Line__c(Source_Record_Id__c=String.valueOf(line.id),Description__c=line.name,Unit__c=line.unit,
                Quantity__c=line.quantity,Native_Unit_Price__c=line.nativeUnitPrice,Native_Amount__c=line.nativeAmount.setScale(6,RoundingMode.HALF_UP),
                Pricing_Mode__c=line.pricingMode,Native_Minimum__c=line.nativeMinimum,Native_Lumpsum__c=line.nativeLumpsum,
                Accounting_USD__c=(review.currencyCode=='USD'?line.nativeAmount:line.nativeAmount/review.rate).setScale(6,RoundingMode.HALF_UP),Currency__c=review.currencyCode,FX_Rate__c=review.rate,FX_Revision__c=review.rateId,Original_Line__c=line.originalLineId);
            snapshot.put(parent,document.Id);lines.add(snapshot);
        }
        if(lines.isEmpty()) throw new AuraHandledException('Native document line evidence is required.');
        managed=true;try { FcosTradeDocumentLineStore.insertForAuthorizedDocument(documentId,lines); } finally { managed=false; }
    }

    /**
     * A document is the sharing boundary. The immutable child evidence remains
     * private, so its system-mode store must always invoke this with-sharing
     * proof first.
     */
    public static void assertDocumentReadAccess(Set<Id> documentIds) {
        if(documentIds==null || documentIds.isEmpty()) throw new AuraHandledException('An issued business document is required.');
        Set<Id> buyers=new Set<Id>(),suppliers=new Set<Id>(),nominations=new Set<Id>();
        for(Id documentId:documentIds) {
            if(documentId==null) throw new AuraHandledException('An issued business document is required.');
            Schema.SObjectType type=documentId.getSObjectType();
            if(type==Invoice__c.SObjectType) buyers.add(documentId);
            else if(type==Supplier_Invoice__c.SObjectType) suppliers.add(documentId);
            else if(type==Nomination__c.SObjectType) nominations.add(documentId);
            else throw new AuraHandledException('Unsupported native document type.');
        }
        // This class is with sharing. Do not replace these parent probes with
        // system mode: visibility of the business document authorizes its lines.
        if(!buyers.isEmpty() && [SELECT COUNT() FROM Invoice__c WHERE Id IN:buyers] != buyers.size()) throw new AuraHandledException('The business document is unavailable.');
        if(!suppliers.isEmpty() && [SELECT COUNT() FROM Supplier_Invoice__c WHERE Id IN:suppliers] != suppliers.size()) throw new AuraHandledException('The business document is unavailable.');
        if(!nominations.isEmpty() && [SELECT COUNT() FROM Nomination__c WHERE Id IN:nominations] != nominations.size()) throw new AuraHandledException('The business document is unavailable.');
    }

    public static List<Trade_Document_Line__c> readForAuthorizedDocument(Id documentId) {
        return FcosTradeDocumentLineStore.readForAuthorizedDocuments(new Set<Id>{documentId},false);
    }

    /** For reissue/document projection: preserves the original immutable line id for each source record. */
    public static Map<Id,Id> originalLineIdsBySourceForAuthorizedDocuments(Set<Id> documentIds) {
        Map<Id,Id> result=new Map<Id,Id>();
        for(Trade_Document_Line__c line:FcosTradeDocumentLineStore.readForAuthorizedDocuments(documentIds,false)) {
            if(!String.isBlank(line.Source_Record_Id__c) && Pattern.matches('[a-zA-Z0-9]{15,18}',line.Source_Record_Id__c)) result.put(Id.valueOf(line.Source_Record_Id__c),line.Id);
        }
        return result;
    }
    public static String parentField(Schema.SObjectType type) {
        if(type==Invoice__c.SObjectType) return 'Buyer_Invoice__c';
        if(type==Supplier_Invoice__c.SObjectType) return 'Supplier_Invoice__c';
        if(type==Nomination__c.SObjectType) return 'Nomination__c';
        throw new AuraHandledException('Unsupported native document type.');
    }
    public static void guard(List<Trade_Document_Line__c> rows, Boolean inserting) {
        for (Trade_Document_Line__c row : rows) {
            if (managed && row.FX_Valuation_Basis__c == null && row.FX_Native_Currency__c == null
                && row.FX_Valuation_Date__c == null && row.Charge_Conversion__c == null) continue;
            if (inserting == true && INVOICE_BASIS.equals(row.FX_Valuation_Basis__c)
                && approvedV2Inserts.remove(v2LineProof(row))) continue;
            row.addError('Document lines are immutable evidence created by the reviewed document workflow.');
        }
    }
}
