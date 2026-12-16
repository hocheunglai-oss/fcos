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

    @IsTest
    static void bdnPreviewUsesDeliveryAndSupplierDefaults() {
        STEM__c stem = new STEM__c(Name = 'Sample STEM', Expected_Delivery_Date__c = Date.newInstance(2026, 12, 11));
        stem.Vessel__r = new Vessel__c(Name = 'JIN HAI WO');
        stem.Port__r = new Port__c(Name = 'QINZHOU');
        Account supplier = new Account(Name = 'Supplier Name', Accounts_Email__c = 'accounts@example.com');

        Map<String, String> draft = InvoiceOverviewController.composeBdn(stem, supplier);
        System.assertEquals('accounts@example.com', draft.get('recipient'));
        System.assertEquals('', draft.get('cc'));
        System.assertEquals('', draft.get('bcc'));
        System.assertEquals('BDN Request - M/V JIN HAI WO at QINZHOU - 2026-12-11', draft.get('subject'));
        System.assertEquals('To Supplier Name\n\nIf delivery is complete, please send us the Bunker Delivery Note (BDN) within Today.'
            + '\n\nThank you.\n\nBest Regards,\nFratelli Cosulich Bunkers (HK) Ltd', draft.get('body'));

        supplier.Accounts_Email__c = null;
        System.assertEquals('', InvoiceOverviewController.composeBdn(stem, supplier).get('recipient'));
    }

    @IsTest
    static void bdnSendUsesEditedAddressesAndMessage() {
        InvoiceOverviewController.EmailData email = InvoiceOverviewController.prepareBdnReminder(
            'first@example.com; second@example.com', 'cc@example.com, another@example.com',
            'bcc@example.com', 'Edited subject', 'Edited message\n\nThanks!'
        );
        System.assertEquals('first@example.com,second@example.com', email.toAddress);
        System.assertEquals('cc@example.com,another@example.com', email.toCCAddress);
        System.assertEquals('bcc@example.com', email.toBCCAddress);
        System.assertEquals('Edited subject', email.subject);
        System.assertEquals('Edited message\n\nThanks!', email.textBody);

        email = InvoiceOverviewController.prepareBdnReminder('to@example.com', null, '', 'Subject', 'Message');
        System.assertEquals('', email.toCCAddress);
        System.assertEquals('', email.toBCCAddress);
    }

    @IsTest
    static void rejectsInvalidBdnDraftsAndIneligibleStem() {
        for (List<String> values : new List<List<String>>{
            new List<String>{' , ; ', '', '', 'Subject', 'Message'},
            new List<String>{'to@example.com', 'bad address', '', 'Subject', 'Message'},
            new List<String>{'to@example.com', '', 'bcc@example', 'Subject', 'Message'},
            new List<String>{'to@example.com', '', '', 'Two\nlines', 'Message'},
            new List<String>{'to@example.com', '', '', 'Subject', ' '}
        }) {
            try {
                InvoiceOverviewController.prepareBdnReminder(values[0], values[1], values[2], values[3], values[4]);
                System.assert(false, 'Invalid draft should be rejected');
            } catch (AuraHandledException expected) {
                System.assertEquals(0, Limits.getEmailInvocations());
            }
        }
        STEM__c delivered = [SELECT Id FROM STEM__c WHERE Delivery_Date__c != null LIMIT 1];
        Account supplier = [SELECT Id FROM Account WHERE Name = 'Overview Test Supplier'];
        try {
            InvoiceOverviewController.sendBdnReminder(delivered.Id, supplier.Id, 'to@example.com', '', '', 'Subject', 'Message');
            System.assert(false, 'Ineligible STEM should be rejected before sending');
        } catch (AuraHandledException expected) {
            System.assertEquals(0, Limits.getEmailInvocations());
        }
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
