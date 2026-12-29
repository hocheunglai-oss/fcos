@IsTest
private class FcosOutlookPilotFixtureTest {
    private static final String TEST_INTENT = '074fc6463b3c40abc76306cc61078dad1ceb8d8182972025bacc3a507dccfc62';

    private static User fixtureOperator(Boolean enrolled) {
        String name = 'fcos-fixture-' + (enrolled ? 'enrolled' : 'denied') + '-' + UserInfo.getOrganizationId()
            + '-' + String.valueOf(Datetime.now().getTime()) + '@example.invalid';
        User operator = new User(Username = name, Email = name, LastName = 'Fixture test',
            Alias = 'fxpilot', TimeZoneSidKey = 'Asia/Hong_Kong', LocaleSidKey = 'en_US',
            EmailEncodingKey = 'UTF-8', LanguageLocaleKey = 'en_US', ProfileId = UserInfo.getProfileId());
        insert operator;
        if (enrolled) {
            PermissionSet permission = [SELECT Id FROM PermissionSet
                WHERE Name = 'FCOS_Outlook_Pilot_Fixture_Operator' AND IsOwnedByProfile = false LIMIT 1];
            insert new PermissionSetAssignment(AssigneeId = operator.Id, PermissionSetId = permission.Id);
        }
        return operator;
    }

    @IsTest static void privateOperatorEntrypointCreatesAndRollsBackExactPair() {
        User operator = fixtureOperator(true);
        System.runAs(operator) {
            Savepoint checkpoint = Database.setSavepoint();
            Datetime expiresAt = Datetime.now().addMinutes(5);
            FcosOutlookPilotStemFactory.FixturePair pair = FcosOutlookPilotStemFactory.createReviewedPair(TEST_INTENT, expiresAt);
            System.assertNotEquals(pair.bodyNominationId, pair.pdfNominationId);
            System.assertNotEquals(pair.bodyStemId, pair.pdfStemId);
            try {
                FcosOutlookPilotStemFactory.createReviewedPair(TEST_INTENT, expiresAt);
                System.assert(false, 'Replay must be reconciled by ID readback');
            } catch (Exception error) {
                System.assertEquals('OUTLOOK_PILOT_FIXTURE_PREIMAGE_EXISTS', error.getMessage());
            }
            Database.rollback(checkpoint);
            Set<Id> nominationIds = new Set<Id>{ pair.bodyNominationId, pair.pdfNominationId };
            Set<Id> stemIds = new Set<Id>{ pair.bodyStemId, pair.pdfStemId };
            System.assertEquals(0, [SELECT COUNT() FROM Nomination__c WHERE Id IN :nominationIds]);
            System.assertEquals(0, [SELECT COUNT() FROM STEM_Status__c WHERE Nomination__c IN :nominationIds]);
            System.assertEquals(0, [SELECT COUNT() FROM STEM__c WHERE Id IN :stemIds]);
            System.assertEquals(0, [SELECT COUNT() FROM Account WHERE Id = :pair.accountId]);
            System.assertEquals(0, [SELECT COUNT() FROM Port__c WHERE Id = :pair.portId]);
        }
    }

    @IsTest static void unassignedOperatorAndExpiredWindowAreDenied() {
        User ordinary = fixtureOperator(false);
        User enrolled = fixtureOperator(true);
        System.runAs(ordinary) {
            try {
                FcosOutlookPilotStemFactory.createReviewedPair(TEST_INTENT, Datetime.now().addMinutes(5));
                System.assert(false, 'Assignment is required');
            } catch (Exception error) {
                System.assertEquals('OUTLOOK_PILOT_FIXTURE_OPERATOR_REQUIRED', error.getMessage());
            }
        }
        System.runAs(enrolled) {
            try {
                FcosOutlookPilotStemFactory.createReviewedPair(TEST_INTENT, Datetime.now().addMinutes(-1));
                System.assert(false, 'Expired intent must be refused');
            } catch (Exception error) {
                System.assertEquals('OUTLOOK_PILOT_FIXTURE_WINDOW_INVALID', error.getMessage());
            }
        }
    }

    @IsTest static void historicalSyntheticPairLeavesBusinessAutomationQuiet() {
        System.assertEquals(false, ContextManager.skipTriggers == true);
        Date fixtureDate = Date.newInstance(2024, 12, 27);
        Id accountType = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName().get('Buyer_Supplier').getRecordTypeId();
        Id nominationType = Schema.SObjectType.Nomination__c.getRecordTypeInfosByDeveloperName().get('Buyer').getRecordTypeId();
        Savepoint checkpoint = Database.setSavepoint();
        Integer queued = Limits.getQueueableJobs();
        Integer emails = Limits.getEmailInvocations();
        Integer callouts = Limits.getCallouts();
        String operationId = TEST_INTENT;
        Account buyer = new Account(Name = 'FCOS NOM B Pilot ' + operationId, RecordTypeId = accountType,
            Inactive_Suspended__c = false);
        insert buyer;
        System.assertEquals(queued, Limits.getQueueableJobs(), 'Account insert enqueues automation');
        Port__c port = new Port__c(Name = 'FCOS NOM B Pilot Native Qualification Port', Port_Area__c = 'SINGAPORE',
            Country__c = 'SINGAPORE');
        insert port;
        System.assertEquals(queued, Limits.getQueueableJobs(), 'Port insert enqueues automation');
        List<STEM__c> stems = FcosOutlookPilotStemFactory.insertPair(buyer, operationId);
        System.assertEquals(queued, Limits.getQueueableJobs(), 'Historical STEM insert enqueues automation');
        System.assertEquals(false, FcosOutlookPilotStemFactory.suppressMovementReportForFixtureInsert(stems[0]),
            'Fixture marker must have no effect outside the factory insert');
        List<Nomination__c> nominations = new List<Nomination__c>{
            new Nomination__c(Name = 'FCOS NOM B Pilot | email_body', Account__c = buyer.Id, STEM__c = stems[0].Id,
                RecordTypeId = nominationType, Port__c = port.Id, Expected_Delivery_Date__c = fixtureDate,
                Received__c = '🔴', Deprecated__c = false),
            new Nomination__c(Name = 'FCOS NOM B Pilot | pdf_attachment', Account__c = buyer.Id, STEM__c = stems[1].Id,
                RecordTypeId = nominationType, Port__c = port.Id, Expected_Delivery_Date__c = fixtureDate,
                Received__c = '🔴', Deprecated__c = false)
        };
        insert nominations;
        Set<Id> stemIds = new Map<Id, STEM__c>(stems).keySet();
        Set<Id> nominationIds = new Map<Id, Nomination__c>(nominations).keySet();
        System.assertEquals(2, [SELECT COUNT() FROM STEM_Status__c WHERE Nomination__c IN :nominationIds]);
        System.assertEquals(0, [SELECT COUNT() FROM Cashflow__c WHERE STEM__c IN :stemIds]);
        System.assertEquals(0, [SELECT COUNT() FROM STEM_Payment_Overview__c WHERE STEM__c IN :stemIds]);
        System.assertEquals(0, [SELECT COUNT() FROM Mailing_Record__c WHERE STEM__c IN :stemIds]);
        System.assertEquals(0, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId IN :nominationIds]);
        System.assertEquals(queued, Limits.getQueueableJobs(), 'Buyer nomination insert enqueues automation');
        System.assertEquals(emails, Limits.getEmailInvocations());
        System.assertEquals(callouts, Limits.getCallouts());
        Database.rollback(checkpoint);
        System.assertEquals(0, [SELECT COUNT() FROM Nomination__c WHERE Id IN :nominationIds]);
        System.assertEquals(0, [SELECT COUNT() FROM STEM_Status__c WHERE Nomination__c IN :nominationIds]);
        System.assertEquals(0, [SELECT COUNT() FROM STEM__c WHERE Id IN :stemIds]);
        System.assertEquals(0, [SELECT COUNT() FROM Account WHERE Id = :buyer.Id]);
        System.assertEquals(0, [SELECT COUNT() FROM Port__c WHERE Id = :port.Id]);
    }

    @IsTest static void ordinaryMovementDispatchStillQueues() {
        STEM__c ordinary = new STEM__c(Id = 'a0H000000000001', Name = 'FCOS NOM B Pilot ordinary control');
        Integer queued = Limits.getQueueableJobs();
        System.assertEquals(false, FcosOutlookPilotStemFactory.suppressMovementReportForFixtureInsert(ordinary));
        StemTriggerHandler.uploadSeasearcherPDFs(new List<STEM__c>{ordinary}, null, TriggerOperation.AFTER_INSERT);
        System.assertEquals(queued + 1, Limits.getQueueableJobs(), 'Ordinary insert must still enqueue the Movement report');
    }
}
