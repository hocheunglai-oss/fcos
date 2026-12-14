@isTest
public class InvoiceOverviewControllerTest {
	@TestSetup
	static void makeData(){
		TestDataFactory.prepareDataForNominationConfirmationFlow();
        Account testBuyer = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.BUYER_ACCOUNT_RT_ID];
        String originatedRecordTypeId = Schema.SObjectType.STEM__c.getRecordTypeInfosByName().get('Originated').getRecordTypeId();
        List<STEM__c> stems = new List<STEM__c>();
        stems.add(new STEM__c(
            Account__c = testBuyer.Id,
            Invoice_Date__c = Date.newInstance(2025, 1, 15),
            Invoice_Status__c = 'Invoiced',
            Expected_Delivery_Date__c = Date.today().addDays(-25),
            RecordTypeId = originatedRecordTypeId
        ));
        stems.add(new STEM__c(
            Account__c = testBuyer.Id,
            Invoice_Date__c = Date.newInstance(2025, 1, 10),
            Invoice_Status__c = 'Invoiced',
            Expected_Delivery_Date__c = Date.today().addDays(-30),
            RecordTypeId = originatedRecordTypeId
        ));
        insert stems;
	}
    
    @isTest
    static void testGetStems(){
        Test.startTest();
        Account testSupplier = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.SUPPLIER_ACCOUNT_RT_ID];
        List<STEM__c> stems = [SELECT Id FROM STEM__c WHERE Invoice_Date__c >= 2025-01-01];
        Product2 testProduct = [SELECT Id FROM Product2 LIMIT 1];
        STEM_Line_Item__c stemLineItem = TestDataFactory.createTestStemLineItem('TestName', stems[0].Id, testSupplier.Id, testProduct.Id, 20, 20.00, 30.00, 40, '2 P', true);
        Supplier_Invoice__c supplierInvoice = TestDataFactory.createTestSupplierInvoice('Test invoice', stems[0].Id, testSupplier.Id, null, 60000, Date.today(), 'Not Provided', '2 P', true);
        STEM_Extra_Cost__c stemExtraCost = TestDataFactory.createTestStemExtraCost(stems[1].Id, null, 20.00, 20.00, 20.00, null, null, 10, 'STEM Charge', false);
        stemExtraCost.Supplier__c = testSupplier.Id;
        stemExtraCost.Payment_Term__c = '2 P';
        insert stemExtraCost;
        system.assertEquals(3, InvoiceOverviewController.getStems('', '', null, null, null, 50, 0).size());
        Test.stopTest();
    }
    
    @isTest
	static void testGetEmailData() {
        Test.startTest();
        STEM__c stem = [SELECT Id FROM STEM__c WHERE Enquiry__c != null LIMIT 1];
        Account testSupplier = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.SUPPLIER_ACCOUNT_RT_ID];
        InvoiceOverviewController.EmailData invoiceData = InvoiceOverviewController.getEmailData(stem.Id, testSupplier.Id);
        System.assert(invoiceData.subject.contains('Invoice'));
		Test.stopTest();
	}
    
    @isTest
    static void testSendEmail(){
        Test.startTest();
        STEM__c stem = [SELECT Id, KeyStem__c FROM STEM__c WHERE Enquiry__c != null LIMIT 1];
        Account testSupplier = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.SUPPLIER_ACCOUNT_RT_ID];
        InvoiceOverviewController.EmailData invoiceData = InvoiceOverviewController.getEmailData(stem.Id, testSupplier.Id);
        invoiceData.toAddress = 'test@gmail.com';
		invoiceData.toCCAddress = 'testcc@gmail.com';
		invoiceData.toBCCAddress = 'testbcc@gmail.com';
		invoiceData.senderDisplayName = 'Test name';
        Integer countOfEmailInvocationsBefore = Limits.getEmailInvocations();
        InvoiceOverviewController.sendEmail(invoiceData);
        System.assertNotEquals(countOfEmailInvocationsBefore, Limits.getEmailInvocations(), 'Should have decreased.');
        Test.stopTest();
    }
}