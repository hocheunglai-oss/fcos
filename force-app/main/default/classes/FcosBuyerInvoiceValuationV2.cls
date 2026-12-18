/** Review and record buyer invoices and proformas on a confirmed v2 Sell side. */
public with sharing class FcosBuyerInvoiceValuationV2 {
    private static final Set<String> SOURCE_LINK_FIELDS = new Set<String>{'Buyer_Invoice__c', 'Input__c', 'Issued__c'};
    private static Map<Id, String> authorizedSourceLinks = new Map<Id, String>();
    private static final Set<String> authorizedLegacyProformaLinks = new Set<String>();
    private static Id authorizedProformaDeletion;
    private static final String PROFORMA_HEADER = 'SELECT Id, Name, STEM__c, File__c, Proforma__c, Deprecated__c, Sent__c, Exported__c,'
        + ' Original_Invoice__c, Reissue_Of_Invoice__c, Final_Of_Proforma__c, Reissue_Released_At__c, Reissue_Released_By__c,'
        + ' FX_Valuation_Basis__c, FX_Native_Currency__c, FX_Valuation_Date__c, Invoice_Date__c, Legacy_USD_Charge_Proof__c,'
        + ' Document_Operation_Id__c, Document_Request_Fingerprint__c, Document_FX_Fingerprint__c, Document_FX_Confirmed_At__c,'
        + ' Document_FX_Side__c FROM Invoice__c';

    public class BuyerInvoiceException extends Exception {}
    public class BuyerInvoiceReviewRequiredException extends Exception {}

    public class Request {
        public Id stemId;
        public List<Id> lineIds;
        public Date invoiceDate;
        public Date deliveryDate;
        public Date invoiceDueDate;
        public Boolean proforma = false;
        public Decimal depositNative;
        public Date depositDueDate;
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
        public String presentation;
        public String invoiceName;
        public String refcode;
        public String proformaReference;
        public Decimal depositNative;
        public Date depositDueDate;
    }

    /** The underlying review verifies visible source lines, v2 entry and eligible cash terms. */
    public static Review review(Request request) {
        validateRequest(request);
        FcosTradeDocumentValuationV2.Review fx = request.proforma
            ? FcosTradeDocumentValuationV2.reviewBuyerProforma(request.stemId, request.lineIds, request.invoiceDate)
            : FcosTradeDocumentValuationV2.review(request.stemId, 'Sell', null, request.lineIds, request.invoiceDate);
        validateDeposit(request, fx.nativeTotal);
        Invoice__c proforma = matchingProforma(request);
        assertCompatibleProforma(proforma, fx.sideId, fx.nativeCurrency);
        InvoiceController.InvoiceNumber invoiceNumber = nextNumber(request);
        String presentation = capturePresentation(request, invoiceNumber.refcode);
        Review result = new Review();
        result.fxFingerprint = fx.fingerprint;
        result.intentFingerprint = intentFingerprint(request, fx.fingerprint, presentation, invoiceNumber, proforma);
        result.invoiceDate = fx.invoiceDate;
        result.currencyCode = fx.nativeCurrency;
        result.nativeAmount = fx.nativeTotal;
        result.accountingUsd = fx.lockedUsdTotal;
        result.requiresSettlementEvidence = fx.requiresSettlementEvidence;
        result.approvedRate = fx.approvedRate == null ? null : fx.approvedRate.rate;
        result.approvedRateId = fx.approvedRate == null ? null : fx.approvedRate.rateId;
        result.lines = fx.lines;
        result.presentation = presentation;
        result.invoiceName = invoiceNumber.name;
        result.refcode = invoiceNumber.refcode;
        result.proformaReference = proforma == null ? null : proforma.Name;
        result.depositNative = request.depositNative;
        result.depositDueDate = request.depositDueDate;
        return result;
    }

    public static Id record(Request request, String reviewedFx, String reviewedIntent, String operationId) {
        validateRequest(request);
        if (!FcosTradeCurrencyService.v2EntryAllowed()) {
            throw new BuyerInvoiceException('Buyer invoice-date valuation is disabled for this user.');
        }
        if (!validHash(reviewedFx) || !validHash(reviewedIntent) || String.isBlank(operationId)
            || !Pattern.matches('[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}', operationId)) {
            throw new BuyerInvoiceException('Review the exact buyer invoice and retain its stable operation ID.');
        }
        operationId = operationId.toLowerCase();
        String requestFingerprint = digest(new List<Object>{'buyer-invoice-operation-v2', operationId, reviewedIntent,
            requestEvidence(request, reviewedFx)});
        Id prior = exactRetry(request, operationId, requestFingerprint);
        if (prior != null) return prior;

        try {
            if (request.proforma) {
                FcosTradeDocumentValuationV2.prepareBuyerProforma(request.stemId, request.lineIds, request.invoiceDate, reviewedFx);
            } else {
                FcosTradeDocumentValuationV2.prepareFinalization(request.stemId, 'Sell', null, request.lineIds,
                    request.invoiceDate, FcosTradeDocumentValuationV2.GO_ACTION, reviewedFx);
            }
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException changed) {
            prior = exactRetry(request, operationId, requestFingerprint);
            if (prior != null) return prior;
            if (request.proforma) throw new BuyerInvoiceReviewRequiredException(changed.getMessage());
            throw changed;
        }
        prior = exactRetry(request, operationId, requestFingerprint);
        if (prior != null) return prior;
        // The parent and reviewed lines are locked. Capture presentation once again and persist those exact bytes.
        Invoice__c proforma = matchingProforma(request);
        InvoiceController.InvoiceNumber invoiceNumber = nextNumber(request);
        String presentation = capturePresentation(request, invoiceNumber.refcode);
        if (!reviewedIntent.equals(intentFingerprint(request, reviewedFx, presentation, invoiceNumber, proforma))) {
            throw new BuyerInvoiceReviewRequiredException('Buyer invoice details changed. Review the current invoice before recording it.');
        }
        if (!request.proforma) {
            MasterContractInvoiceReadinessService.assertBuyerAllowed(request.stemId);
            VariableChargeInvoiceReadinessService.assertFinalBuyerInvoiceAllowed(request.stemId);
        }
        Invoice__c invoice = new Invoice__c(STEM__c=request.stemId, Name=invoiceNumber.name, Refcode_Index__c=invoiceNumber.refcode,
            Invoice_Date__c=request.invoiceDate, Delivery_Date__c=request.deliveryDate, Invoice_Due_Date__c=request.invoiceDueDate,
            Proforma__c=false, Deposit_Due_Date__c=request.depositDueDate,
            Document_Presentation_JSON__c=presentation, Document_Operation_Id__c=operationId,
            Document_Request_Fingerprint__c=requestFingerprint);

        Savepoint beforeInvoice = Database.setSavepoint();
        try {
            FcosTradeDocumentLineService.stageV2InvoiceAndLines(invoice, reviewedFx, proforma == null ? null : proforma.Id);
            validateDeposit(request, invoice.Document_Native_Amount__c);
            assertCompatibleProforma(proforma, invoice.Document_FX_Side__c, invoice.FX_Native_Currency__c);
            // The reviewed entry capability authorizes these exact writes without granting generic invoice CRUD.
            Database.insert(invoice, true, AccessLevel.SYSTEM_MODE);
            Set<Id> convertedCharges = FcosTradeDocumentLineService.persistStagedV2Lines(invoice);
            if (!request.proforma) linkLines(invoice, request.lineIds, convertedCharges);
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

    private static Id exactRetry(Request request, String operationId, String requestFingerprint) {
        Id stemId = request.stemId;
        if ([SELECT Id FROM STEM__c WHERE Id=:stemId WITH USER_MODE].isEmpty()) {
            throw new BuyerInvoiceException('The buyer invoice STEM is unavailable.');
        }
        List<Invoice__c> existing = new ProformaReferenceReader().priorOperation(stemId, operationId);
        if (existing.isEmpty()) return null;
        Invoice__c row = existing[0];
        if ((!FcosTradeValuation.INVOICE_BASIS.equals(row.FX_Valuation_Basis__c)
                && !FcosTradeDocumentValuationV2.hasPostedLegacyUsdChargeProof(row))
            || row.Proforma__c != request.proforma || !requestFingerprint.equals(row.Document_Request_Fingerprint__c)) {
            throw new BuyerInvoiceException('This operation ID already belongs to different invoice details.');
        }
        if (row.IsDeleted) {
            throw new BuyerInvoiceReviewRequiredException('The previous buyer document was deleted. Review again before recording a new one.');
        }
        if ([SELECT Id FROM Invoice__c WHERE Id=:row.Id WITH USER_MODE].isEmpty()) {
            throw new BuyerInvoiceException('The recorded buyer invoice is unavailable.');
        }
        return row.Id;
    }

    public static List<Id> reviewedProformaIds(Id stemId) {
        try {
            if (!canReadStem(stemId)) throw new BuyerInvoiceException('Reviewed buyer proformas are unavailable for this STEM.');
            Set<Id> candidates = new ProformaReferenceReader().reviewedIds(stemId);
            List<Id> result = new List<Id>();
            for (Invoice__c visible : [SELECT Id FROM Invoice__c WHERE Id IN :candidates WITH USER_MODE]) {
                result.add(visible.Id);
            }
            if (result.size() != candidates.size()) throw new BuyerInvoiceException('Reviewed buyer proformas are unavailable for this STEM.');
            return result;
        } catch (QueryException inaccessible) {
            throw new BuyerInvoiceException('Reviewed buyer proformas are unavailable for this STEM.');
        }
    }

    public static Map<String,Object> savedProforma(Id stemId, List<Id> lineIds) {
        try {
            if (!FcosTradeCurrencyService.v2EntryAllowed() || !canReadStem(stemId)
                || !FcosTradeDocumentValuationV2.buyerProformaSelectionAvailable(stemId, lineIds, false, false)) return null;
            Invoice__c candidate = findExactProforma(stemId, new Set<Id>(lineIds));
            if (!activeReviewedProforma(candidate)) return null;
            Id invoiceId = candidate.Id;
            List<Invoice__c> visible = [SELECT Id, Name, File__c FROM Invoice__c WHERE Id=:invoiceId WITH USER_MODE];
            if (visible.size() != 1) return null;
            List<Invoice__c> finals = new ProformaReferenceReader().finals(invoiceId);
            if (finals.size() > 1) return null;
            Id finalInvoiceId;
            if (!finals.isEmpty()) {
                Invoice__c finalInvoice = finals[0];
                if (finalInvoice.STEM__c != stemId || finalInvoice.Proforma__c != false || !canReadInvoice(finalInvoice.Id)) return null;
                finalInvoiceId = finalInvoice.Id;
            }
            return new Map<String,Object>{'invoiceId'=>invoiceId, 'name'=>visible[0].Name, 'fileUrl'=>visible[0].File__c,
                'finalInvoiceId'=>finalInvoiceId, 'canDelete'=>finalInvoiceId == null && canDeleteProforma(candidate, lineIds, false)};
        } catch (QueryException inaccessible) {
            return null;
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException unavailable) {
            return null;
        } catch (BuyerInvoiceReviewRequiredException ambiguous) {
            return null;
        }
    }

    public static void deleteReviewedProforma(Id invoiceId) {
        String unavailable = 'This reviewed buyer proforma is unavailable for deletion. Refresh the Invoice tab.';
        try {
            if (!FcosTradeCurrencyService.v2EntryAllowed() || authorizedProformaDeletion != null || !canReadInvoice(invoiceId)) {
                throw new BuyerInvoiceException(unavailable);
            }
            List<Invoice__c> observed = [SELECT STEM__c FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            if (observed.size() != 1 || !canReadStem(observed[0].STEM__c)) throw new BuyerInvoiceException(unavailable);
            Id stemId = observed[0].STEM__c;

            // Finalization and proforma cash writers lock the STEM. The invoice lock also serializes file attachment and send status.
            List<STEM__c> parents = [SELECT Id FROM STEM__c WHERE Id=:stemId WITH SYSTEM_MODE FOR UPDATE];
            List<Invoice__c> locked = Database.query(PROFORMA_HEADER + ' WHERE Id=:invoiceId AND STEM__c=:stemId FOR UPDATE', AccessLevel.SYSTEM_MODE);
            if (parents.size() != 1 || locked.size() != 1 || !canReadStem(stemId) || !canReadInvoice(invoiceId)
                || !activeReviewedProforma(locked[0])) throw new BuyerInvoiceException(unavailable);

            Set<Id> exactLineIds = proformaSourceIds(FcosTradeDocumentLineStore.readForAuthorizedDocuments(new Set<Id>{invoiceId}, false));
            if (exactLineIds == null || !canDeleteProforma(locked[0], new List<Id>(exactLineIds), true)) {
                throw new BuyerInvoiceException(unavailable);
            }

            authorizedProformaDeletion = invoiceId;
            try {
                Database.delete(locked[0], true, AccessLevel.SYSTEM_MODE);
            } finally {
                authorizedProformaDeletion = null;
            }
        } catch (Exception denied) {
            // A lock conflict, removed visibility, or failed reference check cannot authorize the delete.
            throw new BuyerInvoiceException(unavailable);
        }
    }

    public static Boolean consumeReviewedProformaDeletion(Invoice__c invoice) {
        if (!Trigger.isExecuting || Trigger.operationType != System.TriggerOperation.BEFORE_DELETE
            || invoice.Id != authorizedProformaDeletion || !activeReviewedProforma(invoice)) return false;
        authorizedProformaDeletion = null;
        return true;
    }

    private static Boolean canReadStem(Id stemId) {
        return stemId != null && stemId.getSObjectType() == STEM__c.SObjectType
            && ![SELECT Id FROM STEM__c WHERE Id=:stemId WITH USER_MODE].isEmpty();
    }

    private static Boolean canReadInvoice(Id invoiceId) {
        return invoiceId != null && invoiceId.getSObjectType() == Invoice__c.SObjectType
            && ![SELECT Id FROM Invoice__c WHERE Id=:invoiceId WITH USER_MODE].isEmpty();
    }

    private static Boolean activeReviewedProforma(Invoice__c invoice) {
        return invoice != null && invoice.Proforma__c == true && invoice.Deprecated__c == false
            && String.isNotBlank(invoice.Name) && FcosTradeValuation.INVOICE_BASIS.equals(invoice.FX_Valuation_Basis__c)
            && String.isNotBlank(invoice.Document_Operation_Id__c) && validHash(invoice.Document_Request_Fingerprint__c)
            && validHash(invoice.Document_FX_Fingerprint__c) && invoice.Document_FX_Confirmed_At__c != null
            && invoice.Invoice_Date__c != null && invoice.FX_Valuation_Date__c == invoice.Invoice_Date__c
            && new Set<String>{'USD','EUR','HKD'}.contains(invoice.FX_Native_Currency__c)
            && (invoice.Document_FX_Side__c != null || invoice.FX_Native_Currency__c == 'USD')
            && invoice.Legacy_USD_Charge_Proof__c == null && invoice.Original_Invoice__c == null
            && invoice.Reissue_Of_Invoice__c == null && invoice.Final_Of_Proforma__c == null
            && invoice.Reissue_Released_At__c == null && invoice.Reissue_Released_By__c == null;
    }

    private static Boolean canDeleteProforma(Invoice__c invoice, List<Id> lineIds, Boolean lockScope) {
        if (invoice.Sent__c != false || invoice.Exported__c != false
            || !FcosTradeDocumentValuationV2.buyerProformaSelectionAvailable(invoice.STEM__c, lineIds, true, lockScope)) return false;

        return new ProformaReferenceReader().hasNoFinancialReferences(invoice.Id);
    }

    // These bounded reads must see hidden and deleted references. Callers verify the actor's STEM and invoice visibility.
    private without sharing class ProformaReferenceReader {
        List<Invoice__c> priorOperation(Id stemId, String operationId) {
            return [SELECT Id, IsDeleted, FX_Valuation_Basis__c, Document_Request_Fingerprint__c,
                Legacy_USD_Charge_Proof__c, Document_FX_Fingerprint__c, Proforma__c
            FROM Invoice__c WHERE STEM__c=:stemId AND Document_Operation_Id__c=:operationId WITH SYSTEM_MODE LIMIT 1 ALL ROWS];
        }

        Set<Id> reviewedIds(Id stemId) {
            String basis = FcosTradeValuation.INVOICE_BASIS;
            return new Map<Id,Invoice__c>([SELECT Id FROM Invoice__c WHERE STEM__c=:stemId AND Proforma__c=true
                AND FX_Valuation_Basis__c=:basis WITH SYSTEM_MODE]).keySet();
        }

        List<Invoice__c> finals(Id invoiceId) {
            return [SELECT Id, STEM__c, Proforma__c FROM Invoice__c WHERE Final_Of_Proforma__c=:invoiceId
                WITH SYSTEM_MODE LIMIT 2];
        }

        List<Invoice__c> candidates(Id stemId) {
            String basis = FcosTradeValuation.INVOICE_BASIS;
            return Database.query(PROFORMA_HEADER + ' WHERE STEM__c=:stemId AND Proforma__c=true'
                + ' AND Deprecated__c=false AND FX_Valuation_Basis__c=:basis AND Document_Operation_Id__c!=null', AccessLevel.SYSTEM_MODE);
        }

        List<Trade_Document_Line__c> evidence(Set<Id> candidateIds) {
            return [SELECT Buyer_Invoice__c, Source_Record_Id__c, FX_Valuation_Basis__c
            FROM Trade_Document_Line__c WHERE Buyer_Invoice__c IN :candidateIds WITH SYSTEM_MODE];
        }

        Boolean hasNoFinancialReferences(Id invoiceId) {
            return [SELECT Id FROM Invoice__c WHERE Final_Of_Proforma__c=:invoiceId OR Original_Invoice__c=:invoiceId
                    OR Reissue_Of_Invoice__c=:invoiceId WITH SYSTEM_MODE LIMIT 1 ALL ROWS].isEmpty()
                && [SELECT Id FROM Payment__c WHERE Buyer_Invoice__c=:invoiceId WITH SYSTEM_MODE LIMIT 1 ALL ROWS].isEmpty()
                && [SELECT Id FROM Trade_Cash_Event__c WHERE Buyer_Proforma__c=:invoiceId OR Credit_Invoice__c=:invoiceId
                    WITH SYSTEM_MODE LIMIT 1 ALL ROWS].isEmpty()
                && [SELECT Id FROM Trade_Cash_Allocation__c WHERE Buyer_Invoice__c=:invoiceId WITH SYSTEM_MODE LIMIT 1 ALL ROWS].isEmpty()
                && [SELECT Id FROM STEM_Line_Item__c WHERE Buyer_Invoice__c=:invoiceId OR Reissue_Of_Buyer_Invoice__c=:invoiceId
                    WITH SYSTEM_MODE LIMIT 1 ALL ROWS].isEmpty()
                && [SELECT Id FROM STEM_Extra_Cost__c WHERE Buyer_Invoice__c=:invoiceId OR Reissue_Of_Buyer_Invoice__c=:invoiceId
                    WITH SYSTEM_MODE LIMIT 1 ALL ROWS].isEmpty();
        }
    }

    private static Invoice__c findExactProforma(Id stemId, Set<Id> selected) {
        ProformaReferenceReader reader = new ProformaReferenceReader();
        Map<Id,Invoice__c> eligible = new Map<Id,Invoice__c>(reader.candidates(stemId));
        if (eligible.isEmpty()) return null;

        Map<Id,List<Trade_Document_Line__c>> byProforma = new Map<Id,List<Trade_Document_Line__c>>();
        for (Trade_Document_Line__c line : reader.evidence(eligible.keySet())) {
            if (!byProforma.containsKey(line.Buyer_Invoice__c)) byProforma.put(line.Buyer_Invoice__c, new List<Trade_Document_Line__c>());
            byProforma.get(line.Buyer_Invoice__c).add(line);
        }
        Invoice__c matching;
        for (Id invoiceId : byProforma.keySet()) {
            Set<Id> lineIds = proformaSourceIds(byProforma.get(invoiceId));
            if (lineIds == null) {
                throw new BuyerInvoiceReviewRequiredException('Saved proforma line evidence could not be verified. Contact Finance.');
            }
            if (!selected.equals(lineIds)) continue;
            if (matching != null) {
                throw new BuyerInvoiceReviewRequiredException('Multiple proformas match these lines. Contact Finance before finalizing.');
            }
            matching = eligible.get(invoiceId);
        }
        if (matching != null && !canReadInvoice(matching.Id)) {
            throw new BuyerInvoiceReviewRequiredException('The matching buyer proforma is unavailable.');
        }
        return matching;
    }

    private static Set<Id> proformaSourceIds(List<Trade_Document_Line__c> evidence) {
        Set<Id> sourceIds = new Set<Id>();
        for (Trade_Document_Line__c line : evidence) {
            if (!FcosTradeValuation.INVOICE_BASIS.equals(line.FX_Valuation_Basis__c)
                || String.isBlank(line.Source_Record_Id__c)
                || !Pattern.matches('[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?', line.Source_Record_Id__c)) return null;
            Id sourceId = Id.valueOf(line.Source_Record_Id__c);
            if (!sourceIds.add(sourceId)) return null;
        }
        return sourceIds.isEmpty() ? null : sourceIds;
    }

    private static Invoice__c matchingProforma(Request request) {
        Invoice__c matching = findExactProforma(request.stemId, new Set<Id>(request.lineIds));
        if (matching != null) {
            if (request.proforma) {
                throw new BuyerInvoiceReviewRequiredException('These lines already have a reviewed proforma. Use the saved proforma.');
            }
            if (String.isBlank(matching.File__c)) {
                throw new BuyerInvoiceReviewRequiredException('Finish saving the matching proforma PDF before issuing its final invoice.');
            }
        }
        return matching;
    }

    /** Called by the existing atomic USD invoice/PDF save while it holds the STEM lock. */
    public static void stageLegacyFinalLink(Invoice__c invoice, List<String> selection) {
        Request request = new Request();
        request.stemId = invoice.STEM__c;
        request.lineIds = new List<Id>();
        for (String lineId : selection) request.lineIds.add(Id.valueOf(lineId));
        Invoice__c proforma = matchingProforma(request);
        if (proforma == null) return;
        assertCompatibleProforma(proforma, null, 'USD');
        Id proformaId = proforma.Id;
        if (![SELECT Id FROM Invoice__c WHERE Final_Of_Proforma__c=:proformaId WITH SYSTEM_MODE LIMIT 1].isEmpty()) {
            throw new BuyerInvoiceReviewRequiredException('The matching proforma already has a final buyer invoice.');
        }
        invoice.Final_Of_Proforma__c = proformaId;
        authorizedLegacyProformaLinks.add(legacyProformaLinkProof(invoice));
    }

    public static Boolean consumesLegacyFinalLink(Invoice__c invoice) {
        return invoice != null && invoice.Proforma__c == false && invoice.Final_Of_Proforma__c != null
            && authorizedLegacyProformaLinks.remove(legacyProformaLinkProof(invoice));
    }

    private static String legacyProformaLinkProof(Invoice__c invoice) {
        return digest(new List<Object>{UserInfo.getUserId(), invoice.STEM__c, invoice.Name, invoice.Final_Of_Proforma__c,
            invoice.Invoice_Date__c, invoice.Delivery_Date__c, invoice.Invoice_Due_Date__c, invoice.Refcode_Index__c});
    }

    private static void assertCompatibleProforma(Invoice__c proforma, Id side, String currencyCode) {
        if (proforma != null && (proforma.Document_FX_Side__c != side || proforma.FX_Native_Currency__c != currencyCode)) {
            throw new BuyerInvoiceReviewRequiredException('The confirmed trading side or currency differs from the saved proforma.');
        }
    }

    private static InvoiceController.InvoiceNumber nextNumber(Request request) {
        Id stemId = request.stemId;
        if (!request.proforma && request.deliveryDate == null && [SELECT COUNT() FROM STEM_Line_Item__c WHERE STEM__c=:stemId AND Cancelled__c=false] > 0) {
            throw new BuyerInvoiceException('Enter the delivery date before recording a buyer invoice for a product-bearing STEM.');
        }
        STEM__c stem = [SELECT Id, KeyStem__c, Mailing_Requirement__c, Delivery_Date__c,
            (SELECT Id, Refcode_Index__c FROM Invoices__r WHERE Refcode_Index__c != null ORDER BY Refcode_Index__c)
            FROM STEM__c WHERE Id=:stemId WITH SYSTEM_MODE];
        if (!request.proforma && stem.Mailing_Requirement__c != null) {
            if (stem.Mailing_Requirement__c.contains('-7')) {
                throw new BuyerInvoiceException('This buyer requires delivery notes in the same PDF. Use the existing supported invoice workflow.');
            }
            if (stem.Mailing_Requirement__c.contains('-3') && request.invoiceDate != stem.Delivery_Date__c) {
                throw new BuyerInvoiceException('This buyer requires the invoice date to match the STEM delivery date.');
            }
        }
        return request.proforma ? InvoiceController.nextBuyerProformaNumber(stem) : InvoiceController.nextFinalBuyerInvoiceNumber(stem);
    }

    private static String capturePresentation(Request request, String refcode) {
        Map<String,String> presentation = (Map<String,String>)JSON.deserialize(
            FcosNativeInvoiceController.capturePresentation(request.stemId, request.proforma, request.proforma), Map<String,String>.class);
        presentation.put('customerPo', refcode + ' ' + presentation.get('vessel'));
        if (request.depositNative != null) presentation.put('depositNative', String.valueOf(request.depositNative.setScale(2)));
        return JSON.serialize(presentation);
    }

    private static void validateDeposit(Request request, Decimal nativeTotal) {
        if (request.depositNative != null && nativeTotal != null && request.depositNative > nativeTotal) {
            throw new BuyerInvoiceReviewRequiredException('The requested deposit cannot exceed the proforma total.');
        }
    }

    private static void linkLines(Invoice__c invoice, List<Id> lineIds, Set<Id> convertedCharges) {
        if (!authorizedSourceLinks.isEmpty()) throw new BuyerInvoiceException('A reviewed buyer source-link update is already in progress.');
        List<STEM_Line_Item__c> fuel = new List<STEM_Line_Item__c>();
        List<STEM_Extra_Cost__c> extras = new List<STEM_Extra_Cost__c>();
        Boolean oldFuelFlag = ContextManager.avoidSTEMLineItemFiring;
        Boolean oldExtrasFlag = ContextManager.avoidSTEMExtraCostFiring;
        try {
            for (Id lineId : lineIds) {
                authorizedSourceLinks.put(lineId, sourceLinkFingerprint(lineId, invoice.Id, invoice.STEM__c,
                    convertedCharges.contains(lineId) ? null : invoice.Document_FX_Side__c));
                if (lineId.getSObjectType() == STEM_Line_Item__c.SObjectType) {
                    fuel.add(new STEM_Line_Item__c(Id=lineId, Buyer_Invoice__c=invoice.Id, Input__c='🟢', Issued__c=true));
                } else {
                    extras.add(new STEM_Extra_Cost__c(Id=lineId, Buyer_Invoice__c=invoice.Id, Input__c='🟢', Issued__c=true));
                }
            }
            // Match the legacy file-link operation's handling of unrelated trigger work. The FX guard still runs.
            ContextManager.avoidSTEMLineItemFiring = true;
            ContextManager.avoidSTEMExtraCostFiring = true;
            if (!fuel.isEmpty()) Database.update(fuel, true, AccessLevel.SYSTEM_MODE);
            if (!extras.isEmpty()) Database.update(extras, true, AccessLevel.SYSTEM_MODE);
            if (!authorizedSourceLinks.isEmpty()) throw new BuyerInvoiceException('The exact reviewed buyer source links were not admitted.');
        } finally {
            ContextManager.avoidSTEMLineItemFiring = oldFuelFlag;
            ContextManager.avoidSTEMExtraCostFiring = oldExtrasFlag;
            authorizedSourceLinks.clear();
        }
    }

    public static Boolean consumeAuthorizedSourceLink(SObject current, SObject previous) {
        if (current == null || current.Id == null || !authorizedSourceLinks.containsKey(current.Id)) return false;
        Schema.SObjectType sourceType = current.getSObjectType();
        String expected = authorizedSourceLinks.get(current.Id);
        if ((sourceType != STEM_Line_Item__c.SObjectType && sourceType != STEM_Extra_Cost__c.SObjectType)
            || previous == null || previous.Id != current.Id || previous.getSObjectType() != sourceType
            || previous.get('Buyer_Invoice__c') != null || current.get('Buyer_Invoice__c') == null
            || !'🟢'.equals((String)current.get('Input__c')) || current.get('Issued__c') != true
            || !expected.equals(sourceLinkFingerprint(current.Id, (Id)current.get('Buyer_Invoice__c'),
                (Id)current.get('STEM__c'), (Id)current.get('Sell_FX_Side__c')))
            || FcosTradeCurrencyGuard.hasUnexpectedInvoiceSourceChange(current, previous, SOURCE_LINK_FIELDS)) {
            throw new BuyerInvoiceException('The reviewed buyer source link may not change other source evidence.');
        }
        authorizedSourceLinks.remove(current.Id);
        return true;
    }

    private static String sourceLinkFingerprint(Id lineId, Id invoiceId, Id stemId, Id sideId) {
        return digest(new List<Object>{'buyer-v2-source-link', UserInfo.getUserId(), lineId, invoiceId, stemId, sideId});
    }

    private static Boolean validHash(String value) {
        return String.isNotBlank(value) && Pattern.matches('[a-f0-9]{64}', value);
    }

    @TestVisible private static void validateRequest(Request request) {
        if (request == null || request.stemId == null || request.stemId.getSObjectType() != STEM__c.SObjectType
            || request.invoiceDate == null || request.invoiceDueDate == null || request.lineIds == null
            || request.lineIds.isEmpty() || request.lineIds.contains(null)
            || request.lineIds.size() != new Set<Id>(request.lineIds).size()) {
            throw new BuyerInvoiceException('Select a STEM, unique invoice lines, the actual invoice date and invoice due date.');
        }
        if ((request.depositNative == null) != (request.depositDueDate == null)
            || (request.depositNative != null && (!request.proforma || request.depositNative <= 0
            || request.depositNative != request.depositNative.setScale(2, RoundingMode.HALF_UP)))) {
            throw new BuyerInvoiceException('Enter a positive proforma deposit to two decimal places and its due date, or leave both blank.');
        }
        for (Id lineId : request.lineIds) {
            if (lineId.getSObjectType() != STEM_Line_Item__c.SObjectType && lineId.getSObjectType() != STEM_Extra_Cost__c.SObjectType) {
                throw new BuyerInvoiceException('Select only eligible buyer invoice lines.');
            }
        }
    }

    @TestVisible private static String intentFingerprint(Request request, String fxFingerprint, String presentation,
        String invoiceName, String refcode) {
        return digest(new List<Object>{'buyer-invoice-confirm-v2', requestEvidence(request, fxFingerprint),
            presentation, invoiceName, refcode});
    }

    private static String intentFingerprint(Request request, String fxFingerprint, String presentation,
        InvoiceController.InvoiceNumber invoiceNumber, Invoice__c proforma) {
        String documentIntent = intentFingerprint(request, fxFingerprint, presentation, invoiceNumber.name, invoiceNumber.refcode);
        return proforma == null ? documentIntent : digest(new List<Object>{'buyer-final-of-proforma-v2', documentIntent,
            proforma.Id, proforma.Document_FX_Fingerprint__c, proforma.File__c});
    }

    private static List<Object> requestEvidence(Request request, String fxFingerprint) {
        List<Id> canonical = request.lineIds.clone();
        canonical.sort();
        List<Object> evidence = new List<Object>{UserInfo.getUserId(), request.stemId, canonical, request.invoiceDate,
            request.deliveryDate, request.invoiceDueDate, fxFingerprint};
        if (request.proforma) evidence.addAll(new List<Object>{'buyer-proforma', request.depositNative, request.depositDueDate});
        return evidence;
    }

    private static String digest(List<Object> evidence) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(evidence))));
    }
}
