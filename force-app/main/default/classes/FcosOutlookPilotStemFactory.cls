public with sharing class FcosOutlookPilotStemFactory {
    private static final Date FIXTURE_DATE = Date.newInstance(2024, 12, 27);
    private static final String FIXTURE_PREFIX = 'FCOS NOM B Pilot ';
    private static Id insertingBuyer;
    private static Id insertingType;
    private static Set<String> insertingNames;

    public static Boolean suppressMovementReportForFixtureInsert(STEM__c row) {
        return insertingNames != null && row != null && row.Account__c == insertingBuyer
            && row.RecordTypeId == insertingType && insertingNames.contains(row.Name)
            && row.Vessel__c == null && row.Quote__c == null
            && row.Delivery_Date__c == FIXTURE_DATE && row.Expected_Delivery_Date__c == FIXTURE_DATE;
    }

    // Invoked as a single transaction by the protected fixture owner. This
    // method never grants access or accepts IDs of existing records.
    public static FixturePair createReviewedPair(String operationId, Datetime expiresAt) {
        if (!FeatureManagement.checkPermission('FCOS_Outlook_Pilot_Fixture_Operator')) {
            throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_OPERATOR_REQUIRED');
        }
        Long now = Datetime.now().getTime();
        if (String.isBlank(operationId) || !Pattern.matches('[0-9a-f]{64}', operationId)
            || expiresAt == null || expiresAt.getTime() <= now || expiresAt.getTime() - now > 600000) {
            throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_WINDOW_INVALID');
        }

        String accountName = FIXTURE_PREFIX + operationId;
        String shortName = FIXTURE_PREFIX + operationId.substring(0, 32);
        String portName = shortName + ' Port';
        Set<String> stemNames = new Set<String>{ shortName + ' Body', shortName + ' PDF' };
        if ([SELECT COUNT() FROM Account WHERE Name = :accountName WITH USER_MODE] != 0
            || [SELECT COUNT() FROM Port__c WHERE Name = :portName WITH USER_MODE] != 0
            || [SELECT COUNT() FROM STEM__c WHERE Name IN :stemNames WITH USER_MODE] != 0) {
            throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_PREIMAGE_EXISTS');
        }

        Savepoint checkpoint = Database.setSavepoint();
        Integer queued = Limits.getQueueableJobs();
        Integer emails = Limits.getEmailInvocations();
        Integer callouts = Limits.getCallouts();
        try {
            Id accountType = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName().get('Buyer_Supplier').getRecordTypeId();
            Account buyer = new Account(Name = accountName, RecordTypeId = accountType, Inactive_Suspended__c = false);
            insert as user buyer;
            Port__c port = new Port__c(Name = portName, Port_Area__c = 'SINGAPORE', Country__c = 'SINGAPORE');
            insert as user port;
            List<STEM__c> stems = insertPair(buyer, operationId);
            Id buyerType = Schema.SObjectType.Nomination__c.getRecordTypeInfosByDeveloperName().get('Buyer').getRecordTypeId();
            List<Nomination__c> nominations = new List<Nomination__c>{
                newBuyerNomination('email_body', buyer.Id, port.Id, stems[0].Id, buyerType),
                newBuyerNomination('pdf_attachment', buyer.Id, port.Id, stems[1].Id, buyerType)
            };
            insert as user nominations;
            FixturePair pair = new FixturePair();
            pair.accountId = buyer.Id;
            pair.portId = port.Id;
            pair.bodyStemId = stems[0].Id;
            pair.pdfStemId = stems[1].Id;
            pair.bodyNominationId = nominations[0].Id;
            pair.pdfNominationId = nominations[1].Id;
            assertQuietPostimage(pair, queued, emails, callouts);
            return pair;
        } catch (Exception error) {
            Database.rollback(checkpoint);
            throw error;
        }
    }

    private static Nomination__c newBuyerNomination(String source, Id buyer, Id port, Id stem, Id recordTypeId) {
        return new Nomination__c(Name = 'FCOS NOM B Pilot | ' + source, Account__c = buyer, STEM__c = stem,
            RecordTypeId = recordTypeId, Port__c = port, Expected_Delivery_Date__c = FIXTURE_DATE,
            Received__c = '🔴', Deprecated__c = false);
    }

    private static void assertQuietPostimage(FixturePair pair, Integer queued, Integer emails, Integer callouts) {
        Set<Id> stems = new Set<Id>{ pair.bodyStemId, pair.pdfStemId };
        Set<Id> nominations = new Set<Id>{ pair.bodyNominationId, pair.pdfNominationId };
        List<Nomination__c> saved = [
            SELECT Id, Account__c, STEM__c, Port__c, Name, Received__c, Deprecated__c, RecordType.DeveloperName
            FROM Nomination__c WHERE Id IN :nominations WITH USER_MODE
        ];
        if (saved.size() != 2) throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_POSTIMAGE_CHANGED');
        for (Nomination__c row : saved) {
            Boolean body = row.Id == pair.bodyNominationId;
            if (row.STEM__c != (body ? pair.bodyStemId : pair.pdfStemId)
                || row.Account__c != pair.accountId || row.Port__c != pair.portId
                || row.Name != ('FCOS NOM B Pilot | ' + (body ? 'email_body' : 'pdf_attachment'))
                || row.Received__c != '🔴' || row.Deprecated__c || row.RecordType.DeveloperName != 'Buyer') {
                throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_POSTIMAGE_CHANGED');
            }
        }
        List<AggregateResult> statusCounts = [
            SELECT Nomination__c, COUNT(Id) total FROM STEM_Status__c
            WHERE Nomination__c IN :nominations WITH USER_MODE GROUP BY Nomination__c
        ];
        if (statusCounts.size() != 2) throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_POSTIMAGE_CHANGED');
        for (AggregateResult item : statusCounts) {
            if ((Integer)item.get('total') != 1) throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_POSTIMAGE_CHANGED');
        }
        if (Limits.getQueueableJobs() != queued || Limits.getEmailInvocations() != emails
            || Limits.getCallouts() != callouts
            || [SELECT COUNT() FROM Cashflow__c WHERE STEM__c IN :stems WITH USER_MODE] != 0
            || [SELECT COUNT() FROM STEM_Payment_Overview__c WHERE STEM__c IN :stems WITH USER_MODE] != 0
            || [SELECT COUNT() FROM Mailing_Record__c WHERE STEM__c IN :stems WITH USER_MODE] != 0
            || [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId IN :nominations WITH USER_MODE] != 0) {
            throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_BACKGROUND_EFFECT');
        }
    }

    public class FixturePair {
        public Id accountId;
        public Id portId;
        public Id bodyStemId;
        public Id pdfStemId;
        public Id bodyNominationId;
        public Id pdfNominationId;
    }

    @TestVisible private static List<STEM__c> insertPair(Account buyer, String operationId) {
        if (insertingNames != null || buyer == null || buyer.Id == null || String.isBlank(operationId)
            || !Pattern.matches('[0-9a-f]{64}', operationId)
            || buyer.Name != FIXTURE_PREFIX + operationId) {
            throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_CONTEXT_REFUSED');
        }
        Id stemType = Schema.SObjectType.STEM__c.getRecordTypeInfosByDeveloperName().get('Historical').getRecordTypeId();
        String stemPrefix = FIXTURE_PREFIX + operationId.substring(0, 32);
        List<STEM__c> stems = new List<STEM__c>{
            new STEM__c(Name = stemPrefix + ' Body', RecordTypeId = stemType, Account__c = buyer.Id,
                Delivery_Date__c = FIXTURE_DATE, Expected_Delivery_Date__c = FIXTURE_DATE,
                ETA_ETB__c = 'ETA', ETA_Start_Date__c = FIXTURE_DATE),
            new STEM__c(Name = stemPrefix + ' PDF', RecordTypeId = stemType, Account__c = buyer.Id,
                Delivery_Date__c = FIXTURE_DATE, Expected_Delivery_Date__c = FIXTURE_DATE,
                ETA_ETB__c = 'ETA', ETA_Start_Date__c = FIXTURE_DATE)
        };
        insertingBuyer = buyer.Id;
        insertingType = stemType;
        insertingNames = new Set<String>{ stems[0].Name, stems[1].Name };
        Savepoint checkpoint = Database.setSavepoint();
        Integer queued = Limits.getQueueableJobs();
        Integer emails = Limits.getEmailInvocations();
        Integer callouts = Limits.getCallouts();
        try {
            insert as user stems;
            if (Limits.getQueueableJobs() != queued || Limits.getEmailInvocations() != emails
                || Limits.getCallouts() != callouts) {
                throw new PilotFixtureException('OUTLOOK_PILOT_FIXTURE_BACKGROUND_EFFECT');
            }
            return stems;
        } catch (Exception error) {
            Database.rollback(checkpoint);
            throw error;
        } finally {
            insertingNames = null;
            insertingBuyer = null;
            insertingType = null;
        }
    }

    private class PilotFixtureException extends Exception {}
}
