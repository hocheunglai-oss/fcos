@IsTest
private class OverviewReminderTest {
    @IsTest static void previewAndPrepareEditedDraftWithoutSending() {
        Account supplier = new Account(Name = 'Example', Accounts_Email__c = 'accounts@example.com');
        STEM__c stem = new STEM__c(Expected_Delivery_Date__c = Date.today());
        stem.Vessel__r = new Vessel__c(Name = 'Sample');
        stem.Port__r = new Port__c(Name = 'Busan');
        Map<String,String> message = InvoiceOverviewController.composeBdn(stem, supplier);
        System.assert(message.get('body').contains('Bunker Delivery Note (BDN)'));
        System.assert(!message.get('body').toLowerCase().contains('invoice'));
        System.assert(message.get('subject').contains('Sample at Busan'));
        System.assertEquals('accounts@example.com', message.get('recipient'));
        InvoiceOverviewController.EmailData edited = InvoiceOverviewController.prepareBdnReminder(
            'other@example.com', 'cc@example.com', 'bcc@example.com', 'Edited subject', message.get('body')
        );
        System.assertEquals('other@example.com', edited.toAddress);
        System.assertEquals('cc@example.com', edited.toCCAddress);
        System.assertEquals('bcc@example.com', edited.toBCCAddress);
        System.assertEquals('Edited subject', edited.subject);
        System.assertEquals(message.get('body'), edited.textBody);
        System.assertEquals(0, Limits.getEmailInvocations());
    }
    @IsTest static void noRecipientOrIneligibleStem() {
        Map<String, String> preview = InvoiceOverviewController.composeBdn(new STEM__c(), new Account());
        System.assertEquals('', preview.get('recipient'));
        try {
            InvoiceOverviewController.sendBdnReminder(null, null, 'other@example.com', '', '', 'Subject', 'Body');
            System.assert(false, 'Ineligible records must stop before sending.');
        } catch (AuraHandledException expected) { System.assertEquals(0, Limits.getEmailInvocations()); }
        System.assertNotEquals(null, InvoiceOverviewController.getQueuePage(null));
    }
}
