/** Internal supplier invoice-date recording and attachment. */
public with sharing class FcosSupplierInvoiceValuationV2 {
    private static final Set<String> SOURCE_LINK_FIELDS = new Set<String>{
        'Supplier_Invoice__c', 'Supplier_Input__c', 'Supplier_Issued__c'
    };
    private static Map<Id, String> authorizedLegacyFiles = new Map<Id, String>();
    private static Map<Id, String> authorizedSourceLinks = new Map<Id, String>();

    public class SupplierInvoiceException extends Exception {}

    public class Request {
        public Id stemId;
        public Id supplierId;
        public List<Id> lineIds;
        public Date invoiceDate;
        public Date deliveryDate;
        public String reference;
        public String bankDetails;
        public String fcbsReference;
    }

    public class Review {
        public String fxFingerprint;
        public String intentFingerprint;
        public Date invoiceDate;
        public String currencyCode;
        public Decimal nativeAmount;
        public Decimal accountingUsd;
        public Boolean requiresSettlementEvidence;
        public Decimal approvedRate;
        public String approvedRateId;
        public List<FcosTradeDocumentService.Line> lines;
    }

    private class ScopedLines {
        public List<STEM_Line_Item__c> fuel;
        public List<STEM_Extra_Cost__c> extras;
        public String paymentTerm;
    }

    /** Caller presents the actual supplier invoice date and both exact review fingerprints. */
    public static Review review(Request request) {
        requireEntry();
        validateRequest(request);
        FcosTradeDocumentValuationV2.Review fx = FcosTradeDocumentValuationV2.review(
            request.stemId, 'Buy', request.supplierId, request.lineIds, request.invoiceDate);
        ScopedLines lines = selectedLines(request);
        String presentation = supplierPresentation(request);
        Review result = new Review();
        result.fxFingerprint = fx.fingerprint;
        result.intentFingerprint = intentFingerprint(request, fx.fingerprint, lines.paymentTerm, presentation);
        result.invoiceDate = fx.invoiceDate;
        result.currencyCode = fx.nativeCurrency;
        result.nativeAmount = fx.nativeTotal;
        result.accountingUsd = fx.lockedUsdTotal;
        result.requiresSettlementEvidence = fx.requiresSettlementEvidence;
        result.approvedRate = fx.approvedRate == null ? null : fx.approvedRate.rate;
        result.approvedRateId = fx.approvedRate == null ? null : fx.approvedRate.rateId;
        result.lines = fx.lines;
        return result;
    }

    public static Id record(Request request, String reviewedFx, String reviewedIntent, String operationId) {
        requireEntry();
        validateRequest(request);
        assertStemVisible(request.stemId);
        if (!validHash(reviewedFx) || !validHash(reviewedIntent) || String.isBlank(operationId)
            || !Pattern.matches('[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}', operationId)) {
            throw new SupplierInvoiceException('Review the exact supplier invoice and retain its stable operation ID.');
        }
        operationId = operationId.toLowerCase();
        String requestFingerprint = digest(new List<Object>{'supplier-invoice-operation-v2', operationId, reviewedIntent,
            requestEvidence(request, reviewedFx)});
        Id prior = exactRetry(request, operationId, requestFingerprint);
        if (prior != null) return prior;

        try {
            // The exact-date rate is fetched before the helper takes the parent and selection locks.
            FcosTradeDocumentValuationV2.prepareFinalization(request.stemId, 'Buy', request.supplierId, request.lineIds,
                request.invoiceDate, FcosTradeDocumentValuationV2.GO_ACTION, reviewedFx);
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException changed) {
            prior = exactRetry(request, operationId, requestFingerprint);
            if (prior != null) return prior;
            throw changed;
        }
        prior = exactRetry(request, operationId, requestFingerprint);
        if (prior != null) return prior;
        ScopedLines lines = selectedLines(request);
        String presentation = supplierPresentation(request);
        if (!reviewedIntent.equals(intentFingerprint(request, reviewedFx, lines.paymentTerm, presentation))) {
            throw new SupplierInvoiceException('Supplier invoice details changed. Review the current invoice before recording it.');
        }
        MasterContractInvoiceReadinessService.assertSupplierAllowed(request.stemId, request.supplierId);
        VariableChargeInvoiceReadinessService.Readiness readiness = VariableChargeInvoiceReadinessService.evaluateSupplier(
            request.stemId, request.supplierId);
        if (readiness.ready != true) throw new SupplierInvoiceException(readiness.reason + ' ' + readiness.fcosUrl);

        Supplier_Invoice__c invoice = new Supplier_Invoice__c(STEM__c=request.stemId, Supplier__c=request.supplierId,
            Name=request.reference.trim(), Invoice_Date__c=request.invoiceDate, Supplier_Delivery_Date__c=request.deliveryDate,
            Payment_Term__c=lines.paymentTerm, Bank_Details__c=clean(request.bankDetails), FCBS_Reference__c=clean(request.fcbsReference),
            Partial_CIA__c=false, Document_Presentation_JSON__c=presentation, Document_Operation_Id__c=operationId,
            Document_Request_Fingerprint__c=requestFingerprint);
        FcosTradeDocumentLineService.stageV2InvoiceAndLines(invoice, reviewedFx);

        Savepoint beforeInvoice = Database.setSavepoint();
        try {
            Database.insert(invoice, true, AccessLevel.SYSTEM_MODE);
            Set<Id> convertedCharges = FcosTradeDocumentLineService.persistStagedV2Lines(invoice);
            linkLines(invoice, lines, convertedCharges);
            return invoice.Id;
        } catch (Exception failed) {
            Database.rollback(beforeInvoice);
            if (failed instanceof DmlException
                && ((DmlException)failed).getDmlStatusCode(0) == String.valueOf(StatusCode.DUPLICATE_VALUE)) {
                prior = exactRetry(request, operationId, requestFingerprint);
                if (prior != null) return prior;
            }
            throw failed;
        }
    }

    /** Find recorded V2 invoices the current issuer can finish on this STEM. */
    public static List<Supplier_Invoice__c> pendingAttachments(Id stemId) {
        assertStemVisible(stemId);
        Id issuerId = UserInfo.getUserId();
        String invoiceBasis = FcosTradeValuation.INVOICE_BASIS;
        Set<Id> pendingIds = new Map<Id, Supplier_Invoice__c>([
            SELECT Id FROM Supplier_Invoice__c
            WHERE STEM__c=:stemId AND CreatedById=:issuerId AND Proforma__c=false
            AND (FX_Valuation_Basis__c=:invoiceBasis OR Legacy_USD_Charge_Proof__c!=null)
            AND Invoice_File__c=null WITH SYSTEM_MODE
        ]).keySet();
        if (pendingIds.isEmpty()) return new List<Supplier_Invoice__c>();
        return [SELECT Id, Name FROM Supplier_Invoice__c WHERE Id IN :pendingIds WITH USER_MODE ORDER BY Name, Id];
    }

    /** Complete the exact V2 invoice with an owned Salesforce File uploaded by its issuer. */
    public static void attachFile(Id invoiceId, Id fileId) {
        requireEntry();
        if (invoiceId == null || invoiceId.getSObjectType() != Supplier_Invoice__c.SObjectType
            || fileId == null || fileId.getSObjectType() != ContentDocument.SObjectType) {
            throw new SupplierInvoiceException('Choose an uploaded file for the supplier invoice.');
        }
        if ([SELECT Id FROM Supplier_Invoice__c WHERE Id=:invoiceId WITH USER_MODE].isEmpty()
            || [SELECT Id FROM ContentDocument WHERE Id=:fileId WITH USER_MODE].isEmpty()) {
            throw new SupplierInvoiceException('The supplier invoice or uploaded file is unavailable.');
        }
        Supplier_Invoice__c invoice = [
            SELECT CreatedById, STEM__c, Proforma__c, FX_Valuation_Basis__c, Invoice_File__c,
                Legacy_USD_Charge_Proof__c, Document_FX_Fingerprint__c
            FROM Supplier_Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE FOR UPDATE
        ];
        Id issuerId = UserInfo.getUserId();
        if (invoice.CreatedById != issuerId || invoice.Proforma__c
            || (!FcosTradeValuation.INVOICE_BASIS.equals(invoice.FX_Valuation_Basis__c)
                && !FcosTradeDocumentValuationV2.hasPostedLegacyUsdChargeProof(invoice))) {
            throw new SupplierInvoiceException('The supplier invoice is unavailable for this attachment.');
        }
        assertStemVisible(invoice.STEM__c);
        List<ContentDocument> files = [
            SELECT Id, FileExtension FROM ContentDocument WHERE Id=:fileId AND OwnerId=:issuerId WITH SYSTEM_MODE FOR UPDATE
        ];
        if (files.isEmpty() || !new Set<String>{'pdf','jpg','jpeg','png'}.contains(files[0].FileExtension?.toLowerCase())) {
            throw new SupplierInvoiceException('Choose your uploaded PDF or image for the supplier invoice.');
        }
        String url = URL.getOrgDomainURL().toExternalForm() + '/' + fileId;
        if (invoice.Invoice_File__c != null && invoice.Invoice_File__c != url) {
            throw new SupplierInvoiceException('The invoice already has a different issued file.');
        }
        List<ContentDocumentLink> links = [
            SELECT LinkedEntityId FROM ContentDocumentLink WHERE ContentDocumentId=:fileId WITH SYSTEM_MODE
        ];
        Boolean linked = false;
        for (ContentDocumentLink link : links) {
            if (link.LinkedEntityId == invoiceId) linked = true;
            else if (link.LinkedEntityId != issuerId) {
                throw new SupplierInvoiceException('Choose a file uploaded for this invoice only.');
            }
        }
        // Let Salesforce apply the linked invoice's supported visibility, as in the native uploader.
        if (!linked) insert as system new ContentDocumentLink(
            ContentDocumentId=fileId, LinkedEntityId=invoiceId, ShareType='V');
        if (invoice.Invoice_File__c == null) {
            if (FcosTradeDocumentValuationV2.hasPostedLegacyUsdChargeProof(invoice)) {
                authorizedLegacyFiles.put(invoiceId, url);
            }
            try {
                update as system new Supplier_Invoice__c(Id=invoiceId, Invoice_File__c=url);
            } finally {
                authorizedLegacyFiles.remove(invoiceId);
            }
        }
    }

    public static Boolean consumesLegacyFileApproval(Id invoiceId, String url) {
        return url != null && url.equals(authorizedLegacyFiles.remove(invoiceId));
    }

    private static void requireEntry() {
        if (!FcosTradeCurrencyService.v2EntryAllowed()) {
            throw new SupplierInvoiceException('Supplier invoice-date valuation is disabled for this user.');
        }
    }

    @TestVisible private static void validateRequest(Request request) {
        if (request == null || request.stemId == null || request.stemId.getSObjectType() != STEM__c.SObjectType
            || request.supplierId == null || request.supplierId.getSObjectType() != Account.SObjectType
            || request.invoiceDate == null || request.deliveryDate == null || String.isBlank(request.reference)
            || request.lineIds == null || request.lineIds.isEmpty() || request.lineIds.size() != new Set<Id>(request.lineIds).size()
            || request.lineIds.contains(null)) {
            throw new SupplierInvoiceException('Select one supplier, unique invoice lines, actual invoice date, delivery date and supplier reference.');
        }
        for (Id lineId : request.lineIds) {
            if (lineId.getSObjectType() != STEM_Line_Item__c.SObjectType && lineId.getSObjectType() != STEM_Extra_Cost__c.SObjectType) {
                throw new SupplierInvoiceException('Select only eligible supplier invoice lines.');
            }
        }
        if (String.isBlank(request.bankDetails)) {
            throw new SupplierInvoiceException('Select the supplier invoice bank details before review.');
        }
        requireLength(request.reference, Supplier_Invoice__c.Name);
        requireLength(request.bankDetails, Supplier_Invoice__c.Bank_Details__c);
        requireLength(request.fcbsReference, Supplier_Invoice__c.FCBS_Reference__c);
    }

    private static void requireLength(String value, Schema.SObjectField field) {
        if (value != null && value.trim().length() > field.getDescribe().getLength()) {
            throw new SupplierInvoiceException('Supplier invoice details exceed the supported field length.');
        }
    }

    private static void assertStemVisible(Id stemId) {
        List<STEM__c> visible = [SELECT Id FROM STEM__c WHERE Id=:stemId WITH USER_MODE];
        if (visible.size() != 1) throw new SupplierInvoiceException('The supplier invoice STEM is unavailable.');
    }

    private static Id exactRetry(Request request, String operationId, String requestFingerprint) {
        Id stemId = request.stemId;
        List<Supplier_Invoice__c> existing = [
            SELECT Id, Supplier__c, FX_Valuation_Basis__c, Document_Request_Fingerprint__c,
                Legacy_USD_Charge_Proof__c, Document_FX_Fingerprint__c
            FROM Supplier_Invoice__c WHERE STEM__c=:stemId AND Document_Operation_Id__c=:operationId WITH SYSTEM_MODE LIMIT 1
        ];
        if (existing.isEmpty()) return null;
        Supplier_Invoice__c row = existing[0];
        if (row.Supplier__c != request.supplierId || (!FcosTradeValuation.INVOICE_BASIS.equals(row.FX_Valuation_Basis__c)
                && !FcosTradeDocumentValuationV2.hasPostedLegacyUsdChargeProof(row))
            || !requestFingerprint.equals(row.Document_Request_Fingerprint__c)) {
            throw new SupplierInvoiceException('This operation ID already belongs to different invoice details.');
        }
        List<Supplier_Invoice__c> visible = [SELECT Id FROM Supplier_Invoice__c WHERE Id=:row.Id WITH USER_MODE];
        if (visible.size() != 1) throw new SupplierInvoiceException('The recorded supplier invoice is unavailable.');
        return row.Id;
    }

    // Called only after invoice valuation verifies caller visibility, exact scope, and current line eligibility.
    private static ScopedLines selectedLines(Request request) {
        Id stemId = request.stemId;
        Id supplierId = request.supplierId;
        List<Id> lineIds = request.lineIds;
        ScopedLines selected = new ScopedLines();
        selected.fuel = [SELECT Id, Payment_Term__c FROM STEM_Line_Item__c
            WHERE Id IN :lineIds AND STEM__c=:stemId AND Original_Supplier__c=:supplierId
            AND Cancelled__c=false AND Supplier_Invoice__c=null WITH SYSTEM_MODE];
        selected.extras = [SELECT Id, Payment_Term__c FROM STEM_Extra_Cost__c
            WHERE Id IN :lineIds AND STEM__c=:stemId AND Supplier__c=:supplierId
            AND Cancelled__c=false AND Supplier_Invoice__c=null WITH SYSTEM_MODE];
        if (selected.fuel.size() + selected.extras.size() != lineIds.size()) {
            throw new SupplierInvoiceException('Every source line must remain uninvoiced on this exact supplier side.');
        }
        Set<String> terms = new Set<String>();
        for (STEM_Line_Item__c row : selected.fuel) terms.add(row.Payment_Term__c);
        for (STEM_Extra_Cost__c row : selected.extras) terms.add(row.Payment_Term__c);
        if (terms.size() != 1 || terms.contains(null) || terms.contains('')) {
            throw new SupplierInvoiceException('Select invoice lines with one supplier payment term.');
        }
        selected.paymentTerm = new List<String>(terms)[0];
        return selected;
    }

    private static void linkLines(Supplier_Invoice__c invoice, ScopedLines lines, Set<Id> convertedCharges) {
        if (!authorizedSourceLinks.isEmpty()) {
            throw new SupplierInvoiceException('A reviewed supplier source-link update is already in progress.');
        }
        try {
            for (STEM_Line_Item__c row : lines.fuel) authorizeSourceLink(invoice, row, convertedCharges);
            for (STEM_Extra_Cost__c row : lines.extras) authorizeSourceLink(invoice, row, convertedCharges);
            if (!lines.fuel.isEmpty()) Database.update(lines.fuel, true, AccessLevel.SYSTEM_MODE);
            if (!lines.extras.isEmpty()) Database.update(lines.extras, true, AccessLevel.SYSTEM_MODE);
            if (!authorizedSourceLinks.isEmpty()) {
                throw new SupplierInvoiceException('The exact reviewed supplier source links were not admitted.');
            }
        } finally {
            authorizedSourceLinks.clear();
        }
    }

    private static void authorizeSourceLink(Supplier_Invoice__c invoice, SObject row, Set<Id> convertedCharges) {
        if (row.Id == null || authorizedSourceLinks.containsKey(row.Id) || invoice.Id == null
            || invoice.STEM__c == null || invoice.Supplier__c == null
            || (invoice.Document_FX_Side__c == null && !FcosTradeDocumentValuationV2.hasPostedLegacyUsdChargeProof(invoice))) {
            throw new SupplierInvoiceException('The admitted supplier invoice and its exact source line are required.');
        }
        authorizedSourceLinks.put(row.Id, sourceLinkFingerprint(row.Id, invoice.Id, invoice.STEM__c,
            invoice.Supplier__c, convertedCharges.contains(row.Id) ? null : invoice.Document_FX_Side__c));
        row.put('Supplier_Invoice__c', invoice.Id);
        row.put('Supplier_Input__c', '🟢');
        row.put('Supplier_Issued__c', true);
    }

    /** Only Trigger.new for an exact in-flight source row can consume this authorization. */
    public static Boolean consumeAuthorizedSourceLink(SObject current, SObject previous) {
        if (current == null || current.Id == null || !authorizedSourceLinks.containsKey(current.Id)) return false;
        String expected = authorizedSourceLinks.get(current.Id);
        Schema.SObjectType sourceType = current.getSObjectType();
        Boolean isFuel = sourceType == STEM_Line_Item__c.SObjectType;
        if ((!isFuel && sourceType != STEM_Extra_Cost__c.SObjectType) || previous == null
            || previous.Id != current.Id || previous.getSObjectType() != sourceType
            || previous.get('Supplier_Invoice__c') != null || current.get('Supplier_Invoice__c') == null
            || !'🟢'.equals((String)current.get('Supplier_Input__c')) || current.get('Supplier_Issued__c') != true
            || !expected.equals(sourceLinkFingerprint(current.Id, (Id)current.get('Supplier_Invoice__c'),
                (Id)current.get('STEM__c'), (Id)current.get(isFuel ? 'Original_Supplier__c' : 'Supplier__c'),
                (Id)current.get('Buy_FX_Side__c')))
            || FcosTradeCurrencyGuard.hasUnexpectedInvoiceSourceChange(current, previous, SOURCE_LINK_FIELDS)) {
            throw new SupplierInvoiceException('The reviewed supplier source link may not change other source evidence.');
        }
        authorizedSourceLinks.remove(current.Id);
        return true;
    }

    private static String sourceLinkFingerprint(Id lineId, Id invoiceId, Id stemId, Id supplierId, Id sideId) {
        return digest(new List<Object>{'supplier-v2-source-link', UserInfo.getUserId(), lineId, invoiceId,
            stemId, supplierId, sideId});
    }

    private static String supplierPresentation(Request request) {
        return FcosNativeCreditController.captureSupplierPresentation(request.stemId, request.supplierId);
    }

    @TestVisible private static String intentFingerprint(Request request, String reviewedFx, String paymentTerm, String presentation) {
        return digest(new List<Object>{'supplier-invoice-confirm-v2', requestEvidence(request, reviewedFx), paymentTerm, presentation});
    }

    private static List<Object> requestEvidence(Request request, String reviewedFx) {
        List<Id> canonical = request.lineIds.clone();
        canonical.sort();
        return new List<Object>{UserInfo.getUserId(), request.stemId, request.supplierId, canonical, request.invoiceDate,
            request.deliveryDate, clean(request.reference), clean(request.bankDetails), clean(request.fcbsReference), reviewedFx};
    }

    private static String clean(String value) {
        return String.isBlank(value) ? null : value.trim();
    }

    private static Boolean validHash(String value) {
        return !String.isBlank(value) && Pattern.matches('[a-f0-9]{64}', value);
    }

    private static String digest(List<Object> fields) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(fields))));
    }
}
