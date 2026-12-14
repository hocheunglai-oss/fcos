@IsTest
private class FcosBuyerInvoiceValuationV2Test {
    private static Id fakeId(Schema.SObjectType type, String suffix) {
        return Id.valueOf(type.getDescribe().getKeyPrefix() + suffix);
    }
    private static FcosBuyerInvoiceValuationV2.Request request() {
        FcosBuyerInvoiceValuationV2.Request result = new FcosBuyerInvoiceValuationV2.Request();
        result.stemId = fakeId(STEM__c.SObjectType, '000000000001');
        result.lineIds = new List<Id>{fakeId(STEM_Line_Item__c.SObjectType, '000000000001'),
            fakeId(STEM_Extra_Cost__c.SObjectType, '000000000002')};
        result.invoiceDate = Date.newInstance(2026, 11, 30);
        result.deliveryDate = result.invoiceDate.addDays(-1);
        result.invoiceDueDate = result.invoiceDate.addDays(30);
        return result;
    }
    @TestSetup static void fixture() {
        Profile trader = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1];
        User actor = new User(Alias='fxbuyv2', LastName='Buyer invoice v2 review test', Email='fxbuyv2@example.invalid',
            Username='fxbuyv2.' + UserInfo.getOrganizationId() + '.' + System.now().getTime() + '@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=trader.Id);
        insert actor;
        List<PermissionSetAssignment> grants = new List<PermissionSetAssignment>();
        for (PermissionSet permission : [SELECT Id FROM PermissionSet
            WHERE Name IN ('Fcos_Trading_FX_Access','Fcos_Trading_FX_Amend_Access','Fcos_Trading_FX_Settlement','Fcos_Trading_FX_Data','FCOS_Variable_Charges_User')]) {
            grants.add(new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=permission.Id));
        }
        System.assertEquals(5, grants.size());
        insert grants;
        System.runAs(actor) {
            Fcos_Trading_FX_Setting__c configured = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            configured.SetupOwnerId = UserInfo.getOrganizationId();
            configured.Enabled__c = true;
            configured.Cash_Enabled__c = true;
            configured.Valuation_V2_Enabled__c = true;
            configured.Valuation_V2_Entry_Enabled__c = true;
            upsert configured;
            Test.startTest();
            FcosBuyerInvoiceForeignV2Fixtures.prepareInvoiceStem();
            Test.stopTest();
        STEM_Line_Item__c line = [SELECT STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        STEM__c stem = [SELECT Account__c FROM STEM__c WHERE Id=:line.STEM__c];
        update new Account(Id=stem.Account__c, Banking_Preference__c='DBS');
        DBS_Bank__c bank = DBS_Bank__c.getOrgDefaults();
        if (bank == null) bank = new DBS_Bank__c(SetupOwnerId=UserInfo.getOrganizationId());
        bank.Beneficiary_Bank__c='Synthetic bank';
        bank.Beneficiary__c='Synthetic beneficiary';
        bank.Account_No__c='Synthetic account';
        upsert bank;
        }
    }

    @IsTest static void reviewsUsdWithoutWritesThenRecordsAndReplaysExactly() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            confirmUsdSide(selected);
            FcosBuyerInvoiceValuationV2.Request details = request();
            details.stemId=selected.STEM__c;
            details.lineIds=new List<Id>{selected.Id};
            Test.startTest();
            Integer beforeReview=Limits.getDmlStatements();
            FcosBuyerInvoiceValuationV2.Review reviewed=FcosBuyerInvoiceValuationV2.review(details);
            System.assertEquals(true, InvoiceController.buyerUsesInvoiceDateRates(details.stemId, details.lineIds));
            Map<String,Object> desktopReview = InvoiceController.reviewBuyerInvoiceV2(details.stemId, details.lineIds,
                details.invoiceDate, details.deliveryDate, details.invoiceDueDate);
            System.assertEquals(reviewed.intentFingerprint, desktopReview.get('intentFingerprint'));
            System.assertEquals(beforeReview, Limits.getDmlStatements());
            System.assertEquals('USD', reviewed.currencyCode);
            System.assertEquals(reviewed.nativeAmount, reviewed.accountingUsd);
            System.assertEquals(details.invoiceDate, reviewed.invoiceDate);
            System.assertEquals(1, reviewed.lines.size());
            System.assertEquals(selected.Id, reviewed.lines[0].id);
            System.assertNotEquals(null, reviewed.presentation);
            System.assertEquals(FcosBuyerInvoiceValuationV2.intentFingerprint(details, reviewed.fxFingerprint, reviewed.presentation, reviewed.invoiceName, reviewed.refcode), reviewed.intentFingerprint);
            String operationId = '00000000-abcd-4123-8123-000000000001';
            Map<String,Object> rejected = InvoiceController.recordBuyerInvoiceV2(details.stemId, details.lineIds,
                details.invoiceDate, details.deliveryDate, details.invoiceDueDate, reviewed.fxFingerprint, 'a'.repeat(64), operationId);
            System.assertEquals('review_required', rejected.get('state'));
            System.assertEquals(beforeReview, Limits.getDmlStatements());
            Map<String,Object> posted = InvoiceController.recordBuyerInvoiceV2(details.stemId, details.lineIds, details.invoiceDate,
                details.deliveryDate, details.invoiceDueDate, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId);
            System.assertEquals('recorded', posted.get('state'));
            Id invoiceId = (Id)posted.get('invoiceId');
            System.assertEquals(invoiceId, FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId));
            details.invoiceDueDate = details.invoiceDueDate.addDays(1);
            try {
                FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId);
                System.assert(false, 'Different request must not replay the original operation.');
            } catch (FcosBuyerInvoiceValuationV2.BuyerInvoiceException expected) {
                System.assert(expected.getMessage().contains('different invoice details'), expected.getMessage());
            }
            Test.stopTest();
            Invoice__c invoice = [SELECT Name, Refcode_Index__c, FX_Valuation_Date__c, Amount__c, Document_Native_Amount__c, File__c,
                Document_Presentation_JSON__c FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(reviewed.invoiceName, invoice.Name);
            System.assertEquals(reviewed.refcode, invoice.Refcode_Index__c);
            System.assertEquals(details.invoiceDate, invoice.FX_Valuation_Date__c);
            System.assertEquals(reviewed.accountingUsd, invoice.Amount__c);
            System.assertEquals(reviewed.nativeAmount, invoice.Document_Native_Amount__c);
            System.assertEquals(reviewed.presentation, invoice.Document_Presentation_JSON__c);
            System.assertEquals(null, invoice.File__c);
            Integer beforePdf = Limits.getDmlStatements();
            System.assertEquals('V2 buyer invoice PDF test', FcosBuyerInvoicePdfV2.render(invoiceId).toString());
            System.assertEquals(beforePdf, Limits.getDmlStatements(), 'PDF generation must not mutate the issued invoice.');
            Database.SaveResult unauthorized = Database.update(new Invoice__c(Id=invoiceId,
                File__c='https://example.invalid/unreviewed.pdf'), false);
            System.assertEquals(false, unauthorized.isSuccess(), 'An upload that did not go through the exact file authority must fail.');
            Id stemId = details.stemId;
            List<STEM_Line_Item__c> unrelatedBefore = [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c
                FROM STEM_Line_Item__c WHERE STEM__c=:stemId AND Id!=:selected.Id WITH SYSTEM_MODE ORDER BY Id];
            List<STEM_Extra_Cost__c> extraBefore = [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c
                FROM STEM_Extra_Cost__c WHERE STEM__c=:stemId WITH SYSTEM_MODE ORDER BY Id];
            String fileUrl = InvoiceController.attachBuyerInvoicePdfV2(invoiceId);
            Integer beforeReplay = Limits.getDmlStatements();
            System.assertEquals(fileUrl, FcosBuyerInvoicePdfV2.attach(invoiceId));
            System.assertEquals(beforeReplay, Limits.getDmlStatements(), 'Exact PDF replay must not create another file.');
            Invoice__c withPdf = [SELECT File__c, Amount__c, Document_Native_Amount__c, Document_Presentation_JSON__c
                FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(fileUrl, withPdf.File__c);
            System.assertEquals(invoice.Amount__c, withPdf.Amount__c);
            System.assertEquals(invoice.Document_Native_Amount__c, withPdf.Document_Native_Amount__c);
            System.assertEquals(invoice.Document_Presentation_JSON__c, withPdf.Document_Presentation_JSON__c);
            System.assertEquals(unrelatedBefore, [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c
                FROM STEM_Line_Item__c WHERE STEM__c=:stemId AND Id!=:selected.Id WITH SYSTEM_MODE ORDER BY Id]);
            System.assertEquals(extraBefore, [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c
                FROM STEM_Extra_Cost__c WHERE STEM__c=:stemId WITH SYSTEM_MODE ORDER BY Id]);
            Id fileId = Id.valueOf(fileUrl.substringAfterLast('/'));
            System.assertEquals(1, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId=:invoiceId AND ContentDocumentId=:fileId]);


            STEM_Line_Item__c linked = [SELECT Buyer_Invoice__c, Issued__c FROM STEM_Line_Item__c WHERE Id=:selected.Id WITH SYSTEM_MODE];
            System.assertEquals(invoiceId, linked.Buyer_Invoice__c);
            System.assertEquals(true, linked.Issued__c);
            List<Trade_Document_Line__c> lines = [SELECT Source_Record_Id__c, Native_Amount__c, Accounting_USD__c
                FROM Trade_Document_Line__c WHERE Buyer_Invoice__c=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(1, lines.size());
            System.assertEquals(String.valueOf(selected.Id), lines[0].Source_Record_Id__c);
            System.assertEquals(reviewed.nativeAmount, lines[0].Native_Amount__c);
            System.assertEquals(reviewed.accountingUsd, lines[0].Accounting_USD__c);

        }
    }
    @IsTest static void ordinaryUsdProformaLinksToTheNormalFinalInvoice() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c, Unit_Sell_At__c, Sell_USD_Unit_Price_Precise__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            FcosBuyerInvoiceValuationV2.Request details = request();
            details.stemId=selected.STEM__c;
            details.lineIds=new List<Id>{selected.Id};
            details.proforma=true;
            details.deliveryDate=null;
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Review full = FcosBuyerInvoiceValuationV2.review(details);
            System.assertEquals('USD', full.currencyCode);
            System.assertEquals(full.nativeAmount, full.accountingUsd);
            System.assertEquals(null, full.depositNative);
            System.assertEquals(null, full.approvedRate);
            details.depositNative=0.01;
            details.depositDueDate=details.invoiceDate.addDays(7);
            FcosBuyerInvoiceValuationV2.Review reviewed = FcosBuyerInvoiceValuationV2.review(details);
            System.assertNotEquals(full.intentFingerprint, reviewed.intentFingerprint);
            String operationId = '00000000-abcd-4123-8123-000000000218';
            Id proformaId = FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId);
            System.assertEquals(proformaId, FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId));
            String proformaPdf = FcosBuyerInvoicePdfV2.attach(proformaId);
            System.assertEquals(proformaPdf, FcosBuyerInvoicePdfV2.attach(proformaId));
            STEM_Line_Item__c unclaimed = [SELECT Buyer_Invoice__c FROM STEM_Line_Item__c WHERE Id=:selected.Id];
            System.assertEquals(null, unclaimed.Buyer_Invoice__c);
            PageReference proformaPage = FcosNativeInvoiceController.pdfPage(proformaId, true);
            System.assertEquals(Page.FcosBuyerProforma.getUrl(),proformaPage.getUrl().substringBefore('?'));
            System.assertEquals(Page.FcosNativeInvoice.getUrl(),
                FcosNativeInvoiceController.pdfPage(proformaId, false).getUrl().substringBefore('?'));
            Trade_Document_Line__c savedPrice = [SELECT Native_Unit_Price__c FROM Trade_Document_Line__c
                WHERE Buyer_Invoice__c=:proformaId];
            System.assertEquals(selected.Sell_USD_Unit_Price_Precise__c ?? selected.Unit_Sell_At__c,
                savedPrice.Native_Unit_Price__c);
            Test.setCurrentPage(proformaPage);
            FcosNativeInvoiceController document = new FcosNativeInvoiceController();
            System.assertEquals('PROFORMA INVOICE', document.title);
            System.assertEquals('0.01', document.depositRequested);
            System.assertEquals(details.depositDueDate, document.depositDueDate);
            System.enqueueJob(new IssueOrdinaryUsdFinal(details, proformaId, proformaPdf));
            Test.stopTest();
        }
    }

    @IsTest static void exactSavedProformaCanBeDeletedWithoutChangingItsFileOrStem() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        Id stemId = selected.STEM__c;
        System.runAs(actor) {
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Request details = request();
            details.stemId = stemId;
            details.lineIds = new List<Id>{selected.Id};
            details.deliveryDate = null;
            details.proforma = true;
            System.assertEquals(null, InvoiceController.getSavedBuyerProformaV2(stemId, details.lineIds));
            FcosBuyerInvoiceValuationV2.Review reviewed = FcosBuyerInvoiceValuationV2.review(details);
            Id invoiceId = FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint,
                '00000000-abcd-4123-8123-000000000220');
            Map<String,Object> withoutPdf = InvoiceController.getSavedBuyerProformaV2(stemId, details.lineIds);
            System.assertEquals(invoiceId, withoutPdf.get('invoiceId'));
            System.assertEquals(null, withoutPdf.get('fileUrl'));
            System.assertEquals(new List<Id>{invoiceId}, InvoiceController.getReviewedBuyerProformaIds(stemId));
            System.assertEquals(null, InvoiceController.getSavedBuyerProformaV2(stemId, new List<Id>{selected.Id, selected.Id}));
            System.assertEquals(null, InvoiceController.getSavedBuyerProformaV2(stemId,
                new List<Id>{selected.Id, fakeId(STEM_Extra_Cost__c.SObjectType, '000000000021')}));
            String pdf = FcosBuyerInvoicePdfV2.attach(invoiceId);
            System.enqueueJob(new VerifyReviewedProformaDeletion(details, invoiceId, pdf, reviewed));
            Test.stopTest();
        }
    }

    @IsTest static void sentFlagPreservesRecordedUsdProformaWithoutAnFxSide() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            FcosBuyerInvoiceValuationV2.Request details = request();
            details.stemId = selected.STEM__c;
            details.lineIds = new List<Id>{selected.Id};
            details.deliveryDate = null;
            details.proforma = true;
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Review reviewed = FcosBuyerInvoiceValuationV2.review(details);
            Id invoiceId = FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint,
                reviewed.intentFingerprint, '00000000-abcd-4123-8123-000000000230');
            String pdf = FcosBuyerInvoicePdfV2.attach(invoiceId);
            Invoice__c beforeUpdate = [SELECT Amount__c, Sent__c, Document_FX_Side__c FROM Invoice__c WHERE Id=:invoiceId];
            System.assertEquals(null, beforeUpdate.Document_FX_Side__c);
            System.assertEquals(false, beforeUpdate.Sent__c);
            System.assert(beforeUpdate.Amount__c > 0, 'Exercise a positive saved proforma amount.');
            Id stemId = selected.STEM__c;
            Integer initialPayments = [SELECT COUNT() FROM Payment__c WHERE STEM__c=:stemId OR Buyer_Invoice__c=:invoiceId];

            // Exercise the same trigger path as the email controller before it sends mail.
            System.assertEquals(false, ContextManager.avoidInvoiceFiring);
            Database.update(new Invoice__c(Id=invoiceId, Sent__c=true), AccessLevel.SYSTEM_MODE);

            Invoice__c sent = [SELECT Amount__c, Sent__c, File__c FROM Invoice__c WHERE Id=:invoiceId];
            System.assertEquals(true, sent.Sent__c);
            System.assertEquals(beforeUpdate.Amount__c, sent.Amount__c);
            System.assertEquals(pdf, sent.File__c);
            STEM_Line_Item__c stillUnissued = [SELECT Buyer_Invoice__c, Issued__c FROM STEM_Line_Item__c WHERE Id=:selected.Id];
            System.assertEquals(null, stillUnissued.Buyer_Invoice__c);
            System.assertEquals(false, stillUnissued.Issued__c);
            System.assertEquals(initialPayments,
                [SELECT COUNT() FROM Payment__c WHERE STEM__c=:stemId OR Buyer_Invoice__c=:invoiceId]);
            System.assertEquals(0, Limits.getEmailInvocations());
            Test.stopTest();
        }
    }

    @IsTest static void sentAndExportedProformasRejectGovernedDeletion() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Request details = request();
            details.stemId = selected.STEM__c;
            details.lineIds = new List<Id>{selected.Id};
            details.deliveryDate = null;
            details.proforma = true;
            FcosBuyerInvoiceValuationV2.Review reviewed = FcosBuyerInvoiceValuationV2.review(details);
            Id invoiceId = FcosBuyerInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint,
                '00000000-abcd-4123-8123-000000000222');
            Boolean normalTriggers = ContextManager.avoidInvoiceFiring;
            ContextManager.avoidInvoiceFiring = true;
            try {
                Database.update(new Invoice__c(Id=invoiceId, Sent__c=true), AccessLevel.SYSTEM_MODE);
                assertDeletionUnavailable(invoiceId);
                System.assertEquals(false, InvoiceController.getSavedBuyerProformaV2(details.stemId, details.lineIds).get('canDelete'));
                Database.update(new Invoice__c(Id=invoiceId, Sent__c=false, Exported__c=true), AccessLevel.SYSTEM_MODE);
                assertDeletionUnavailable(invoiceId);
                System.assertEquals(false, InvoiceController.getSavedBuyerProformaV2(details.stemId, details.lineIds).get('canDelete'));
            } finally {
                ContextManager.avoidInvoiceFiring = normalTriggers;
            }
            Test.stopTest();
        }
    }

    private static void assertDeletionUnavailable(Id invoiceId) {
        try {
            InvoiceController.deleteReviewedBuyerProforma(invoiceId);
            System.assert(false, 'A protected invoice must remain intact.');
        } catch (AuraHandledException denied) {
            System.assert(denied.getMessage().contains('unavailable for deletion'), denied.getMessage());
        }
        System.assertEquals(1, [SELECT COUNT() FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE]);
    }

    private class VerifyReviewedProformaDeletion implements Queueable {
        private FcosBuyerInvoiceValuationV2.Request details;
        private Id invoiceId;
        private String pdf;
        private String invoiceName;
        private String fxFingerprint;
        private String intentFingerprint;

        VerifyReviewedProformaDeletion(FcosBuyerInvoiceValuationV2.Request details, Id invoiceId, String pdf,
                FcosBuyerInvoiceValuationV2.Review reviewed) {
            this.details = details;
            this.invoiceId = invoiceId;
            this.pdf = pdf;
            invoiceName = reviewed.invoiceName;
            fxFingerprint = reviewed.fxFingerprint;
            intentFingerprint = reviewed.intentFingerprint;
        }

        public void execute(QueueableContext context) {
            Id stemId = details.stemId;
            Id contentDocumentId = Id.valueOf(pdf.substringAfterLast('/'));
            Id evidenceId = [SELECT Id FROM Trade_Document_Line__c WHERE Buyer_Invoice__c=:invoiceId WITH SYSTEM_MODE].Id;
            Map<String,Object> withPdf = InvoiceController.getSavedBuyerProformaV2(stemId, details.lineIds);
            System.assertEquals(invoiceName, withPdf.get('name'));
            System.assertEquals(pdf, withPdf.get('fileUrl'));
            System.assertEquals(true, withPdf.get('canDelete'));
            Boolean normalTriggers = ContextManager.avoidInvoiceFiring;
            ContextManager.avoidInvoiceFiring = true;
            try {
                Database.DeleteResult unauthorized = Database.delete(new Invoice__c(Id=invoiceId), false, AccessLevel.SYSTEM_MODE);
                System.assertEquals(false, unauthorized.isSuccess(), 'Reviewed records must reject uncoupled delete DML.');
                System.assertEquals('Retain the posted invoice valuation and use the governed amendment workflow.',
                    unauthorized.getErrors()[0].getMessage());
            } finally {
                ContextManager.avoidInvoiceFiring = normalTriggers;
            }

            STEM__c beforeStem = [SELECT Delivery_Date__c FROM STEM__c WHERE Id=:stemId];
            List<STEM_Line_Item__c> beforeFuel = [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c,
                Is_Purchase_CSV_Exported__c FROM STEM_Line_Item__c WHERE STEM__c=:stemId WITH SYSTEM_MODE ORDER BY Id];
            List<STEM_Extra_Cost__c> beforeCharges = [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c,
                Is_Purchase_CSV_Exported__c FROM STEM_Extra_Cost__c WHERE STEM__c=:stemId WITH SYSTEM_MODE ORDER BY Id];
            InvoiceController.deleteReviewedBuyerProforma(invoiceId);
            System.assertEquals(true, [SELECT IsDeleted FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE ALL ROWS].IsDeleted);
            System.assertEquals(1, [SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId=:contentDocumentId AND IsLatest=true]);
            Trade_Document_Line__c preserved = [SELECT Buyer_Invoice__c, Source_Record_Id__c FROM Trade_Document_Line__c
                WHERE Id=:evidenceId WITH SYSTEM_MODE];
            System.assertEquals(null, preserved.Buyer_Invoice__c);
            System.assertEquals(String.valueOf(details.lineIds[0]), preserved.Source_Record_Id__c);
            System.assertEquals(beforeStem, [SELECT Delivery_Date__c FROM STEM__c WHERE Id=:stemId]);
            System.assertEquals(beforeFuel, [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c,
                Is_Purchase_CSV_Exported__c FROM STEM_Line_Item__c WHERE STEM__c=:stemId WITH SYSTEM_MODE ORDER BY Id]);
            System.assertEquals(beforeCharges, [SELECT Id, Buyer_Invoice__c, Input__c, Issued__c,
                Is_Purchase_CSV_Exported__c FROM STEM_Extra_Cost__c WHERE STEM__c=:stemId WITH SYSTEM_MODE ORDER BY Id]);
            System.assertEquals(null, InvoiceController.getSavedBuyerProformaV2(stemId, details.lineIds));
            Map<String,Object> deletedOperation = InvoiceController.recordBuyerProformaV2(stemId, details.lineIds,
                details.invoiceDate, details.deliveryDate, details.invoiceDueDate, null, null, fxFingerprint,
                intentFingerprint, '00000000-abcd-4123-8123-000000000220');
            System.assertEquals('review_required', deletedOperation.get('state'));
            System.assertNotEquals(null, FcosBuyerInvoiceValuationV2.review(details).fxFingerprint);
        }
    }

    private class IssueOrdinaryUsdFinal implements Queueable {
        private FcosBuyerInvoiceValuationV2.Request details;
        private Id proformaId;
        private String proformaPdf;
        IssueOrdinaryUsdFinal(FcosBuyerInvoiceValuationV2.Request details, Id proformaId, String proformaPdf) {
            this.details=details;
            this.proformaId=proformaId;
            this.proformaPdf=proformaPdf;
        }
        public void execute(QueueableContext context) {
            Invoice__c finalInvoice = InvoiceController.saveFinalBuyerInvoicePdf(details.stemId,
                new List<String>{String.valueOf(details.lineIds[0])}, details.invoiceDate.addDays(8),
                details.invoiceDate.addDays(3), details.invoiceDueDate, EncodingUtil.base64Encode(Blob.valueOf('synthetic PDF')));
            Invoice__c issued = [SELECT Proforma__c, Final_Of_Proforma__c, FX_Valuation_Basis__c, File__c FROM Invoice__c WHERE Id=:finalInvoice.Id WITH SYSTEM_MODE];
            System.assertEquals(proformaId, issued.Final_Of_Proforma__c);
            System.assertEquals(false, issued.Proforma__c);
            System.assertEquals(null, issued.FX_Valuation_Basis__c);
            System.assertNotEquals(null, issued.File__c);
            Map<String,Object> proforma = InvoiceController.getSavedBuyerProformaV2(details.stemId, details.lineIds);
            System.assertEquals(finalInvoice.Id, proforma.get('finalInvoiceId'));
            System.assertEquals(false, proforma.get('canDelete'));
            assertDeletionUnavailable(proformaId);
            Database.SaveResult unauthorized = Database.update(new Invoice__c(Id=issued.Id, Final_Of_Proforma__c=null), false);
            System.assertEquals(false, unauthorized.isSuccess());
            System.assertEquals(proformaPdf, [SELECT File__c FROM Invoice__c WHERE Id=:proformaId].File__c);
        }
    }
    @IsTest static void recordsLegacyUsdWithEurChargeAndAttachesReviewedPdf() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            FcosBuyerInvoiceValuationV2.Request details = request();
            details.stemId = selected.STEM__c;
            STEM_Extra_Cost__c charge = TestDataFactory.createTestStemExtraCost(
                selected.STEM__c, null, 1, 120, 0, null, null, null, 'STEM Charge', false);
            charge.Fixed__c = false;
            charge.Sell_USD_Unit_Price_Precise__c = 120;
            FcosTradeValuation.ApprovedRate tradeRate = new FcosTradeValuation.ApprovedRate(
                'EUR/USD', 'fixture-confirmation-rate', 1.2, details.invoiceDate, details.invoiceDate);
            charge.Sell_Charge_Pricing__c = JSON.serialize(FcosTradeChargePricing.projectAtApprovedRate(
                selected.STEM__c, null, 'Sell', 'EUR', false,
                new FcosTradeChargePricing.Terms(100, null, null), details.invoiceDate, tradeRate));
            Boolean priorTriggerState = ContextManager.avoidSTEMExtraCostFiring;
            FcosStemChargeCurrencyStore.managedTerms.add(FcosStemChargeCurrencyStore.writeKey(charge, 'Sell'));
            try {
                ContextManager.avoidSTEMExtraCostFiring = true;
                Database.insert(charge, true, AccessLevel.SYSTEM_MODE);
            } finally {
                ContextManager.avoidSTEMExtraCostFiring = priorTriggerState;
                FcosStemChargeCurrencyStore.managedTerms.clear();
            }
            details.lineIds = new List<Id>{selected.Id, charge.Id};
            Test.setMock(HttpCalloutMock.class, new MixedChargeRate());
            Test.startTest();
            // Opening the invoice form checks existing proformas before reviewing a new document.
            System.assertEquals(true, FcosTradeDocumentValuationV2.buyerProformaSelectionAvailable(
                details.stemId, details.lineIds, false, false), 'Both types of selected lines must be readable.');
            System.assertEquals(null, InvoiceController.getSavedBuyerProformaV2(details.stemId, details.lineIds),
                'A valid mixed selection with no existing proforma should return no match.');
            System.assertEquals(false, FcosTradeDocumentValuationV2.buyerProformaSelectionAvailable(
                details.stemId, new List<Id>{selected.Id, charge.Id, charge.Id}, false, false));
            System.assertEquals(0, Limits.getDmlStatements(), 'Looking for a saved proforma must be read-only.');

            FcosBuyerInvoiceValuationV2.Review review = FcosBuyerInvoiceValuationV2.review(details);
            String operation = '00000000-abcd-4123-8123-000000000005';
            Id invoiceId = FcosBuyerInvoiceValuationV2.record(details, review.fxFingerprint, review.intentFingerprint, operation);
            System.assertEquals(invoiceId, FcosBuyerInvoiceValuationV2.record(
                details, review.fxFingerprint, review.intentFingerprint, operation));
            Test.stopTest();

            Test.setCurrentPage(Page.FcosNativeInvoice);
            ApexPages.currentPage().getParameters().put('id', String.valueOf(invoiceId));
            FcosNativeInvoiceController pdf = new FcosNativeInvoiceController();
            System.assertEquals('USD', pdf.currencyCode);
            System.assertEquals(2, pdf.lines.size());
            Set<String> lineAmounts = new Set<String>();
            for (FcosNativeInvoiceController.DisplayLine line : pdf.lines) lineAmounts.add(line.amount);
            System.assert(lineAmounts.contains('125.00'));
            String file = FcosBuyerInvoicePdfV2.attach(invoiceId);
            System.assertEquals(file, FcosBuyerInvoicePdfV2.attach(invoiceId));

            Invoice__c invoice = [SELECT Amount__c, Document_FX_Side__c, Document_FX_Fingerprint__c,
                FX_Valuation_Basis__c, Legacy_USD_Charge_Proof__c
                FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(null, invoice.Document_FX_Side__c);
            System.assertEquals(null, invoice.FX_Valuation_Basis__c);
            System.assertEquals(review.fxFingerprint, invoice.Legacy_USD_Charge_Proof__c);
            System.assertEquals(review.accountingUsd, invoice.Amount__c);
        }
    }

    private class MixedChargeRate implements HttpCalloutMock {
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> payload = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('EUR/USD', payload.get('pair'));
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true, 'version'=>2, 'purpose'=>'valuation', 'environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'), 'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>payload.get('pair'), 'valuationDate'=>payload.get('valuationDate'),
                'rate'=>new Map<String,Object>{
                    'rateId'=>'12345678-abcd-4321-9876-123456789abc', 'rate'=>'1.25',
                    'effectiveFrom'=>payload.get('valuationDate'), 'effectiveTo'=>payload.get('valuationDate')
                }
            }));
            return response;
        }
    }

    private static void confirmUsdSide(STEM_Line_Item__c selected) {
        FcosTradeCurrencyService.V2PricingRequest pricing = new FcosTradeCurrencyService.V2PricingRequest();
        pricing.recordId=selected.Id;
        pricing.direction='Sell';
        pricing.currencyCode='USD';
        pricing.amendmentReason='Retain buyer price for invoice review test';
        pricing.nativePricesById=new Map<Id,FcosTradeSideValuation.Prices>();
        for (STEM_Line_Item__c line : [SELECT Id, Unit_Sell_At__c, Sell_USD_Unit_Price_Precise__c
            FROM STEM_Line_Item__c WHERE STEM__c=:selected.STEM__c AND Cancelled__c=false]) {
            Decimal price = line.Sell_USD_Unit_Price_Precise__c ?? line.Unit_Sell_At__c;
            pricing.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price, null, null));
        }
        for (STEM_Extra_Cost__c line : [SELECT Id, Fixed__c, Unit_Price__c, Sell_USD_Unit_Price_Precise__c,
            Minimum_Sell_At__c, Lumpsum_Price__c FROM STEM_Extra_Cost__c WHERE STEM__c=:selected.STEM__c AND Cancelled__c=false]) {
            Decimal price = line.Sell_USD_Unit_Price_Precise__c ?? (line.Fixed__c ? 0 : line.Unit_Price__c);
            pricing.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price, line.Minimum_Sell_At__c, line.Lumpsum_Price__c));
        }
        FcosTradeCurrencyService.V2Review pricingReview = FcosTradeCurrencyService.reviewV2(pricing);
        FcosTradeCurrencyService.confirmV2(pricing, pricingReview.fingerprint);
    }

    @IsTest static void issuedInvoiceSupportsReadOnlyActualPaymentDateAllocationReview() {
        User actor = [SELECT Id FROM User WHERE LastName='Buyer invoice v2 review test' LIMIT 1];
        STEM_Line_Item__c selected = [SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            confirmUsdSide(selected);
            FcosBuyerInvoiceValuationV2.Request details = request();
            Id stemId = selected.STEM__c;
            details.stemId=stemId; details.lineIds=new List<Id>{selected.Id};
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Review approved = FcosBuyerInvoiceValuationV2.review(details);
            Id invoiceId = FcosBuyerInvoiceValuationV2.record(details, approved.fxFingerprint, approved.intentFingerprint,
                '00000000-abcd-4123-8123-000000000202');
            InvoiceController.attachBuyerInvoicePdfV2(invoiceId);
            FcosTradeCashService.V2CaptureRequest payment = new FcosTradeCashService.V2CaptureRequest();
            payment.anchorId=selected.Id; payment.direction='Sell'; payment.paymentDate=details.invoiceDate.addDays(1);
            payment.nativeAmount=1; payment.bankCurrencyCode='USD'; payment.bankNativeAmount=1;
            payment.bankEvidence='Synthetic received amount for the invoice preview';
            for (Schema.PicklistEntry bank : Payment__c.Bank__c.getDescribe().getPicklistValues()) {
                if (bank.isActive()) { payment.bankName=bank.getValue(); break; }
            }
            FcosTradeCashValuationV2.Capture capture = FcosTradeCashService.previewV2Cash(payment);
            Id eventId = FcosTradeCashService.recordV2Cash(payment, capture.fingerprint,
                '00000000-abcd-4123-8123-000000000201');
            Integer beforeAllocation = Limits.getDmlStatements();
            FcosTradeCashAllocationPreviewV2.Preview allocation = FcosTradeCashAllocationPreviewV2.preview(
                stemId, eventId, invoiceId, 1);
            System.assertEquals('USD', allocation.currencyCode);
            System.assertEquals(1, allocation.paymentUsd);
            System.assertEquals(1, allocation.invoiceCarryingUsd);
            System.assertEquals(0, allocation.settlementFxUsd);
            System.assertEquals(beforeAllocation, Limits.getDmlStatements());
            System.enqueueJob(new RecordReviewedAllocation(stemId,eventId,invoiceId,allocation.fingerprint));
            Test.stopTest();
        }
    }
    private class RecordReviewedAllocation implements Queueable {
        private Id stemId;
        private Id eventId;
        private Id invoiceId;
        private String reviewFingerprint;
        RecordReviewedAllocation(Id stemId,Id eventId,Id invoiceId,String reviewFingerprint) {
            this.stemId=stemId; this.eventId=eventId; this.invoiceId=invoiceId; this.reviewFingerprint=reviewFingerprint;
        }
        public void execute(QueueableContext context) {
            String operationKey='00000000-abcd-4123-8123-000000000203';
            Map<String,Object> applied = FcosTradeCashService.recordInvoiceApplication(
                stemId,eventId,invoiceId,1,null,reviewFingerprint,operationKey);
            System.assertEquals('recorded', applied.get('state'));
            Id allocationId = (Id) applied.get('id');
            Integer afterRecord = Limits.getDmlStatements();
            System.assertEquals(allocationId, FcosTradeCashService.recordInvoiceApplication(
                stemId,eventId,invoiceId,1,null,reviewFingerprint,operationKey).get('id'));
            System.assertEquals(afterRecord,Limits.getDmlStatements(),'Acknowledged retry needs no write.');
            Trade_Cash_Allocation__c row = [SELECT Event_Sequence__c, Allocated_Native_Amount__c, Allocated_Cash_USD__c,
                Invoice_Carrying_USD__c, Payment__c FROM Trade_Cash_Allocation__c WHERE Id=:allocationId WITH SYSTEM_MODE];
            System.assertEquals(1,row.Event_Sequence__c);
            System.assertEquals(1,row.Allocated_Native_Amount__c);
            System.assertEquals(1,row.Allocated_Cash_USD__c);
            System.assertEquals(1,row.Invoice_Carrying_USD__c);
            System.assertEquals(null,row.Payment__c,'Unqualified legacy Payment rollups must stay untouched.');
            List<Map<String,String>> choices = FcosTradeCashService.invoiceCashOptions(stemId);
            System.assertEquals(1, choices.size(), 'Only the issued versioned invoice is eligible on this STEM.');
            System.assertEquals(String.valueOf(invoiceId), choices[0].get('value'));
            System.assert(choices[0].get('label').startsWith('Buyer: '));
            FcosTradePaidInvoiceReportV2.Result paid = FcosTradeCashService.invoiceCashReport(stemId,invoiceId);
            System.assertEquals(Date.newInstance(2026,11,30),paid.invoiceDate);
            System.assertEquals(1,paid.cashUsdTotal);
            System.assertEquals(1,paid.cashLines.size());
            System.assertEquals(Date.newInstance(2026,12,1),paid.cashLines[0].cashDate);
            try {
                FcosTradeCashService.recordInvoiceApplication(stemId,eventId,invoiceId,2,null,reviewFingerprint,operationKey);
                System.assert(false,'A changed request must never recover an unrelated allocation.');
            } catch (FcosTradeCashAllocationPreviewV2.PreviewException expected) {
                System.assert(expected.getMessage().contains('different cash application'));
            }
            FcosTradeCashAllocationPreviewV2.Preview reverse = FcosTradeCashService.reviewInvoiceApplication(
                stemId,eventId,invoiceId,null,allocationId);
            System.assertEquals(-1, reverse.nativeAmount);
            System.assertEquals(-1, reverse.paymentUsd);
            String reverseOperation='00000000-abcd-4123-8123-000000000204';
            Map<String,Object> reversed = FcosTradeCashService.recordInvoiceApplication(
                stemId,eventId,invoiceId,null,allocationId,reverse.fingerprint,reverseOperation);
            System.assertEquals('recorded', reversed.get('state'));
            Id reversalId = (Id) reversed.get('id');
            Integer afterReversal=Limits.getDmlStatements();
            System.assertEquals(reversalId,FcosTradeCashService.recordInvoiceApplication(
                stemId,eventId,invoiceId,null,allocationId,reverse.fingerprint,reverseOperation).get('id'));
            System.assertEquals(afterReversal,Limits.getDmlStatements());
            FcosTradeCashAllocationPreviewV2.Preview availableAgain = FcosTradeCashAllocationPreviewV2.preview(
                stemId,eventId,invoiceId,1);
            System.assertEquals(1,availableAgain.cashNativeRemaining);
        }
    }

    @IsTest static void intentBindsExactInvoiceScopeAndPresentation() {
        FcosBuyerInvoiceValuationV2.Request details = request();
        FcosBuyerInvoiceValuationV2.validateRequest(details);
        String original = FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSA');
        details.lineIds = new List<Id>{details.lineIds[1], details.lineIds[0]};
        System.assertEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSA'));
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'changed fx', 'presentation', 'INV-1', 'REFSA'));
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'changed presentation', 'INV-1', 'REFSA'));
        details.invoiceDate = details.invoiceDate.addDays(1);
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSA'));
        details.invoiceDate = details.invoiceDate.addDays(-1);
        details.deliveryDate = details.deliveryDate.addDays(1);
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSA'));
        details.deliveryDate = details.deliveryDate.addDays(-1);
        details.invoiceDueDate = details.invoiceDueDate.addDays(1);
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSA'));
        details.invoiceDueDate = details.invoiceDueDate.addDays(-1);
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-2', 'REFSA'));
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSB'));
        details.lineIds.remove(0);
        System.assertNotEquals(original, FcosBuyerInvoiceValuationV2.intentFingerprint(details, 'fx', 'presentation', 'INV-1', 'REFSA'));
    }
    @IsTest static void invalidSelectionsFailBeforeReview() {
        FcosBuyerInvoiceValuationV2.Request details = request();
        details.lineIds.add(details.lineIds[0]);
        Integer beforeReview = Limits.getDmlStatements();
        try {
            FcosBuyerInvoiceValuationV2.review(details);
            System.assert(false, 'Duplicate lines must fail closed.');
        } catch (FcosBuyerInvoiceValuationV2.BuyerInvoiceException expected) {
            System.assert(expected.getMessage().contains('unique invoice lines'));
        }
        System.assertEquals(beforeReview, Limits.getDmlStatements());
        details = request();
        details.lineIds = new List<Id>{fakeId(Account.SObjectType, '000000000001')};
        try {
            FcosBuyerInvoiceValuationV2.review(details);
            System.assert(false, 'Other object types must fail closed.');
        } catch (FcosBuyerInvoiceValuationV2.BuyerInvoiceException expected) {
            System.assert(expected.getMessage().contains('eligible buyer invoice lines'));
        }
        details = request();
        details.invoiceDueDate = null;
        try {
            FcosBuyerInvoiceValuationV2.review(details);
            System.assert(false, 'Missing due date must fail closed.');
        } catch (FcosBuyerInvoiceValuationV2.BuyerInvoiceException expected) {
            System.assert(expected.getMessage().contains('invoice due date'));
        }
    }
}
