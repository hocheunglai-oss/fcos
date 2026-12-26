@isTest
public class InvoiceTriggerHandlerTest {
    @TestSetup
	static void makeData(){
		FcosBuyerInvoiceForeignV2Fixtures.prepareNominationConfirmationStem();
	}
    
	@isTest
    static void testDeprecateVersions(){
        Test.startTest();
        STEM__c stem = [SELECT Id FROM STEM__c];
        STEM_Line_Item__c stemLineItem = [SELECT Id FROM STEM_Line_Item__c LIMIT 1];
        Account testSupplier = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.SUPPLIER_ACCOUNT_RT_ID];
        STEM_Extra_Cost__c stemExtraCost = TestDataFactory.createTestStemExtraCost(stem.Id, null, 1000,31,31,31,31,31,'STEM Charge', false);
        stemExtraCost.Supplier__c = testSupplier.Id;
        insert stemExtraCost;
        List<String> extraIds = new List<String>{stemLineItem.Id, stemExtraCost.Id};
        Invoice__c invoice = InvoiceController.createInvoice(stem.Id, extraIds, false, false, Date.today(), Date.today(), Date.today());
        InvoiceController.generateInvoicePDF(invoice.Id, invoice.Name, extraIds, 'Test Body', false);
        invoice.Deprecated__c = true;
        update invoice;
    }
    
    @isTest
    static void testDeleteContentDocuments(){
        Test.startTest();
        STEM__c stem = [SELECT Id FROM STEM__c];
        Invoice__c invoice = new Invoice__c(Name = '00001T-INV-1', Deprecated__c = false, STEM__c = stem.Id);
        insert invoice;
        ContentVersion contentVersion = new ContentVersion( Title  = 'INV-1', PathOnClient = 'INV-1.pdf', VersionData = Blob.valueOf('Test Content'), IsMajorVersion = true);
        insert contentVersion; 
		List<ContentDocument> documents = [SELECT Id, Title, LatestPublishedVersionId FROM ContentDocument];
		//create ContentDocumentLink  record 
    	ContentDocumentLink cdl = New ContentDocumentLink();
        cdl.LinkedEntityId = invoice.id;
        cdl.ContentDocumentId = documents[0].Id;
        insert cdl;
        delete invoice;
        system.assertEquals(0, [SELECT Id FROM ContentDocumentLink WHERE LinkedEntityId =: invoice.Id].size());
        Test.stopTest();
    }

    @isTest
    static void deleteBuyerInvoiceWithNoStemLinesOrExtraCosts() {
        STEM__c seeded = [SELECT Id, Account__c FROM STEM__c LIMIT 1];
        // The empty STEM becomes Cancelled during the invoice delete. Originated supports
        // that status even in orgs that enforce the restricted picklist.
        Map<String, Schema.RecordTypeInfo> stemTypes =
            STEM__c.SObjectType.getDescribe().getRecordTypeInfosByDeveloperName();
        Id originated = stemTypes.get('Originated').getRecordTypeId();
        STEM__c emptyStem = new STEM__c(
            Name = 'Empty STEM invoice delete regression',
            KeyStem__c = 'HK2698259T',
            RecordTypeId = originated,
            Account__c = seeded.Account__c
        );

        Boolean priorSkip = ContextManager.skipTriggers;
        ContextManager.skipTriggers = true;
        try {
            // The setup STEM and a test transaction can reuse the same Originated refcode.
            seeded.RecordTypeId = stemTypes.get('Historical').getRecordTypeId();
            seeded.KeyStem__c = 'INV-SEED-' + String.valueOf(seeded.Id).left(15);
            update seeded;
            insert emptyStem;
        } finally {
            ContextManager.skipTriggers = priorSkip;
        }
        Invoice__c invoice = new Invoice__c(Name = 'HK2698259T-INV-1', STEM__c = emptyStem.Id);
        insert invoice;
        System.assertEquals(0, [SELECT COUNT() FROM STEM_Line_Item__c WHERE STEM__c = :emptyStem.Id]);
        System.assertEquals(0, [SELECT COUNT() FROM STEM_Extra_Cost__c WHERE STEM__c = :emptyStem.Id]);

        Test.startTest();
        delete invoice;
        Test.stopTest();

        System.assertEquals(0, [SELECT COUNT() FROM Invoice__c WHERE Id = :invoice.Id]);
        System.assertEquals('Cancelled', [SELECT Invoice_Status__c FROM STEM__c WHERE Id = :emptyStem.Id].Invoice_Status__c);
    }
}
