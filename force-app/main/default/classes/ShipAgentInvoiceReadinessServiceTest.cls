@IsTest
private class ShipAgentInvoiceReadinessServiceTest {
    @TestSetup
    static void makeData() {
        Integer queueableJobsBefore = Limits.getQueueableJobs();
        TestDataFactory.prepareNominationConfirmationRecords();
        System.assertEquals(queueableJobsBefore, Limits.getQueueableJobs(),
            'The fixture must not enqueue integration jobs.');
        System.assert([SELECT COUNT() FROM STEM__c] > 0, 'The fixture must create a STEM.');
    }

    @IsTest
    static void compatibilityFacadeMatchesCanonicalReadiness() {
        STEM__c stem = [SELECT Id FROM STEM__c LIMIT 1];
        VariableChargeInvoiceReadinessService.Readiness canonical =
            VariableChargeInvoiceReadinessService.evaluateBuyer(stem.Id);
        ShipAgentInvoiceReadinessService.Readiness compatibility =
            ShipAgentInvoiceReadinessService.evaluate(stem.Id);

        System.assertEquals(canonical.ready, compatibility.ready);
        System.assertEquals(canonical.requiresVariableChargeReview, compatibility.requiresShipAgentReview);
        System.assertEquals(canonical.reason, compatibility.reason);
        System.assertEquals(canonical.fcosUrl, compatibility.fcosUrl);
        System.assertEquals(true, compatibility.fcosUrl.contains('tab=variable-charges'));
    }

    @IsTest
    static void compatibilityFacadeFailsClosedAndKeepsInvoiceClassification() {
        ShipAgentInvoiceReadinessService.Readiness invalid =
            ShipAgentInvoiceReadinessService.getReadiness('not-a-salesforce-id');
        System.assertEquals(false, invalid.ready);
        System.assertEquals(true, invalid.requiresShipAgentReview);

        System.assertEquals(false, ShipAgentInvoiceReadinessService.isFinalBuyerInvoice(
            new Invoice__c(Name = 'TEST-CN-1', Proforma__c = false)
        ));
        System.assertEquals(false, ShipAgentInvoiceReadinessService.isFinalBuyerInvoice(
            new Invoice__c(Name = 'TEST-PROFORMA', Proforma__c = true)
        ));
        System.assertEquals(true, ShipAgentInvoiceReadinessService.isFinalBuyerInvoice(
            new Invoice__c(Name = 'TEST-INV-1', Proforma__c = false)
        ));
    }
}
