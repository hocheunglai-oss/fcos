@isTest
public class InvoiceOverviewControllerTest {
    @TestSetup
    static void makeData() {
        Account buyer = TestDataFactory.createTestAccount('Overview Test Buyer', 'BUYER', true);
        TestDataFactory.createTestAccount('Overview Test Supplier', 'SUPPLIER', true);
        Boolean previousSkip = ContextManager.skipTriggers;
        try {
            // These records are read-only inputs for the overview. No nomination or upload is needed.
            ContextManager.skipTriggers = true;
            Vessel__c vessel = TestDataFactory.createTestVessel('Overview Test Vessel', '1234567', null, true);
            Port__c port = TestDataFactory.createTestPort('Overview Test Port', 'CHINA', true);
            Id originated = Schema.SObjectType.STEM__c.getRecordTypeInfosByName().get('Originated').getRecordTypeId();
            List<STEM__c> stems = new List<STEM__c>();
            for (Integer age : new List<Integer>{21, 25, 30}) {
                stems.add(new STEM__c(
                    Name = 'Overview Test STEM ' + age, Account__c = buyer.Id, RecordTypeId = originated,
                    Vessel__c = vessel.Id, Port__c = port.Id, Payment_Term__c = '7',
                    Invoice_Status__c = 'Un-Invoiced', Delivery_Date__c = Date.today().addDays(-age),
                    Invoice_Due_Date__c = Date.today().addDays(-age + 7),
                    Invoice_Date__c = Date.today().addDays(-age), Expected_Delivery_Date__c = Date.today().addDays(-age)
                ));
            }
            insert stems;
        } finally {
            ContextManager.skipTriggers = previousSkip;
        }
    }

    @IsTest
    static void testGetStems() {
        Account supplier = [SELECT Id FROM Account WHERE Name = 'Overview Test Supplier'];
        STEM__c stem = [SELECT Id FROM STEM__c WHERE Account__r.Name = 'Overview Test Buyer' ORDER BY Expected_Delivery_Date__c LIMIT 1];
        STEM_Extra_Cost__c charge = TestDataFactory.createTestStemExtraCost(stem.Id, null, 20, 20, 20, null, null, 10, 'STEM Charge', false);
        charge.Supplier__c = supplier.Id;
        charge.Payment_Term__c = 'CIA';
        Boolean previousSkip = ContextManager.skipTriggers;
        try {
            ContextManager.skipTriggers = true;
            insert charge;
        } finally {
            ContextManager.skipTriggers = previousSkip;
        }
        Test.startTest();
        System.assertEquals(1, InvoiceOverviewController.getStems('', 'Overview Test Supplier', null, Date.today().addDays(-31), Date.today().addDays(-31), 50, 0).size());
        System.assertEquals(3, InvoiceOverviewController.getStems('', 'Overview Test Buyer', null, null, null, 50, 0).size());
        System.assertEquals(1, InvoiceOverviewController.getStems('', 'Overview Test Buyer', Date.today().addDays(-22), null, null, 50, 0).size());
        System.assertEquals(0, InvoiceOverviewController.getStems('', 'Missing Account', null, null, null, 50, 0).size());
        Test.stopTest();
    }

    @isTest
	static void testGetEmailData() {
        Test.startTest();
        STEM__c stem = [SELECT Id FROM STEM__c WHERE Account__r.Name = 'Overview Test Buyer' LIMIT 1];
        Account testSupplier = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.SUPPLIER_ACCOUNT_RT_ID];
        InvoiceOverviewController.EmailData invoiceData = InvoiceOverviewController.getEmailData(stem.Id, testSupplier.Id);
        System.assert(invoiceData.subject.contains('Invoice'));
		Test.stopTest();
	}

    @isTest
    static void testSendEmail(){
        Test.startTest();
        STEM__c stem = [SELECT Id, KeyStem__c FROM STEM__c WHERE Account__r.Name = 'Overview Test Buyer' LIMIT 1];
        Account testSupplier = [SELECT Id FROM Account WHERE RecordTypeId = :FCBStatic.SUPPLIER_ACCOUNT_RT_ID];
        InvoiceOverviewController.EmailData invoiceData = InvoiceOverviewController.getEmailData(stem.Id, testSupplier.Id);
        invoiceData.toAddress = 'to@example.com';
		invoiceData.toCCAddress = 'cc@example.com';
		invoiceData.toBCCAddress = 'bcc@example.com';
		invoiceData.senderDisplayName = 'Test name';
        Integer countOfEmailInvocationsBefore = Limits.getEmailInvocations();
        InvoiceOverviewController.sendEmail(invoiceData);
        System.assertNotEquals(countOfEmailInvocationsBefore, Limits.getEmailInvocations(), 'Should have decreased.');
        Test.stopTest();
    }
}
