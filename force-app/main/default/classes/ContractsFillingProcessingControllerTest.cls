@isTest
public class ContractsFillingProcessingControllerTest {
	@TestSetup
	static void makeData() {
		TestDataFactory.prepareDataForNominationConfirmationFlow();
    }
    
    @isTest
    static void testGetContracts(){
        Test.startTest();
        system.assertEquals(1, ContractsFillingProcessingController.getContracts(null, null, Date.today().addDays(-7), Date.today().addDays(7), 50, 0).size());
        Test.stopTest();
    }

   @IsTest
    static void testRunApp() {
        Test.setMock(HttpCalloutMock.class, new UploadVesselReportAppMock());

        List<ContractsFillingProcessingController.VesselUploadItem> sampleItems =
            new List<ContractsFillingProcessingController.VesselUploadItem>();

        ContractsFillingProcessingController.VesselUploadItem item =
            new ContractsFillingProcessingController.VesselUploadItem();
        // Set fields on item as required by your controller, e.g.:
        // item.imo = '1234567';
        // item.vesselName = 'Test Vessel';
        // item.stemId = ...;
        sampleItems.add(item);

        String jsonPayload = JSON.serialize(sampleItems);

        Test.startTest();
        ContractsFillingProcessingController.runVesselUpload(jsonPayload);
        ContractsFillingProcessingController.runCompanyUpload(jsonPayload);
        Test.stopTest();
    }
}
