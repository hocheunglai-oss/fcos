@IsTest
private class OverviewReminderTest {
    @IsTest static void previewAndSendInTestContextOnly() {
        Account supplier = new Account(Name = 'Example', Accounts_Email__c = 'accounts@example.com');
        STEM__c stem = new STEM__c(Expected_Delivery_Date__c = Date.today());
        stem.Vessel__r = new Vessel__c(Name = 'Sample');
        stem.Port__r = new Port__c(Name = 'Busan');
        Map<String,String> message = InvoiceOverviewController.composeBdn(stem, supplier);
        System.assert(message.get('body').contains('signed Bunker Delivery Note'));
        System.assert(!message.get('body').toLowerCase().contains('invoice'));
        System.assert(message.get('subject').contains('Sample at Busan'));
        System.assertEquals(0, Limits.getEmailInvocations());
        try {
            InvoiceOverviewController.sendReviewed(message, 'other@example.com', message.get('subject'), message.get('body'));
            System.assert(false);
        } catch (AuraHandledException expected) {
            System.assertEquals(0, Limits.getEmailInvocations());
        }
        InvoiceOverviewController.sendReviewed(message, message.get('recipient'), message.get('subject'), message.get('body'));
        System.assertEquals(1, Limits.getEmailInvocations());
    }
    @IsTest static void noRecipientOrIneligibleStem() {
        try {
            InvoiceOverviewController.composeBdn(new STEM__c(), new Account());
            System.assert(false);
        } catch (AuraHandledException expected) { System.assertEquals(0, Limits.getEmailInvocations()); }
        try {
            InvoiceOverviewController.sendBdnReminder(null, null, 'other@example.com', 'test', 'test');
            System.assert(false);
        } catch (AuraHandledException expected) { System.assertEquals(0, Limits.getEmailInvocations()); }
        System.assertNotEquals(null, InvoiceOverviewController.getQueuePage(null));
    }
}
