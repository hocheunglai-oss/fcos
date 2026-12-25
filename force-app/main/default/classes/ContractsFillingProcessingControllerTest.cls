@IsTest
public class ContractsFillingProcessingControllerTest {
    @IsTest
    static void testGetContracts() {
        Account buyer = TestDataFactory.createTestAccount('Contracts test buyer', 'BUYER', true);
        Account supplier = TestDataFactory.createTestAccount('Contracts test supplier', 'SUPPLIER', true);
        Vessel__c vessel = TestDataFactory.createTestVessel('Contracts test vessel', '1234567', null, true);
        Port__c port = TestDataFactory.createTestPort('Contracts test port', 'CHINA', true);
        Date delivery = Date.today();
        STEM__c stem = new STEM__c(
            Name = 'Contracts test STEM',
            RecordTypeId = FCBStatic.HISTORICAL_STEM_RT_ID,
            Account__c = buyer.Id,
            Port__c = port.Id,
            Vessel__c = vessel.Id,
            Delivery_Date__c = delivery,
            Stem_Date__c = delivery
        );
        Nomination__c confirmation = TestDataFactory.createTestNomination(
            'BUYER', buyer.Id, null, null, delivery, port.Id, false);
        Nomination__c nomination = TestDataFactory.createTestNomination(
            'SUPPLIER', supplier.Id, null, null, delivery, port.Id, false);

        // Only the synthetic records are being seeded. The vessel upload queue is unrelated to this read.
        Boolean previousSkip = ContextManager.skipTriggers;
        try {
            ContextManager.skipTriggers = true;
            insert stem;
            confirmation.STEM__c = stem.Id;
            insert confirmation;
            nomination.STEM__c = stem.Id;
            nomination.Buyer_Confirmation__c = confirmation.Id;
            insert nomination;
        } finally {
            ContextManager.skipTriggers = previousSkip;
        }

        Test.startTest();
        List<Nomination__c> contracts = ContractsFillingProcessingController.getContracts(
            null, null, delivery.addDays(-7), delivery.addDays(7), 50, 0);
        Test.stopTest();

        System.assertEquals(1, contracts.size(), 'The buyer confirmation should be returned once.');
        System.assertEquals(confirmation.Id, contracts[0].Id);
        System.assertEquals(1, contracts[0].SupplierNominations__r.size());
        System.assertEquals(nomination.Id, contracts[0].SupplierNominations__r[0].Id);
    }

    @IsTest
    static void testRunApp() {
        UploadMock upload = new UploadMock();
        Test.setMock(HttpCalloutMock.class, upload);

        ContractsFillingProcessingController.VesselUploadItem item =
            new ContractsFillingProcessingController.VesselUploadItem();
        item.imo = '1234567';
        item.accountName = 'Contracts test buyer';
        String payload = JSON.serialize(new List<ContractsFillingProcessingController.VesselUploadItem>{item});
        Upload_Vessel_Report__mdt configuration = Upload_Vessel_Report__mdt.getInstance('Bearer_Token');

        Test.startTest();
        if (configuration != null && !String.isBlank(configuration.Token__c)) {
            ContractsFillingProcessingController.runVesselUpload(payload);
            ContractsFillingProcessingController.runCompanyUpload(payload);
            System.assertEquals(new List<String>{
                'https://fcbhk.org/api/movement',
                'https://fcbhk.org/api/company'
            }, upload.endpoints);
        } else {
            assertUploadRequiresConfiguration(payload, true);
            assertUploadRequiresConfiguration(payload, false);
            System.assertEquals(0, upload.endpoints.size(), 'Neither upload should make an HTTP request without configuration.');
        }
        Test.stopTest();
    }

    private static void assertUploadRequiresConfiguration(String payload, Boolean vesselUpload) {
        try {
            if (vesselUpload) {
                ContractsFillingProcessingController.runVesselUpload(payload);
            } else {
                ContractsFillingProcessingController.runCompanyUpload(payload);
            }
        } catch (AuraHandledException expected) {
            return;
        }
        System.assert(false, 'An upload must reject missing configuration.');
    }

    private class UploadMock implements HttpCalloutMock {
        public List<String> endpoints = new List<String>();

        public HttpResponse respond(HttpRequest request) {
            System.assertEquals('POST', request.getMethod());
            endpoints.add(request.getEndpoint());
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            return response;
        }
    }
}
