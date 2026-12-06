// Retry payment-date valuation after Finance approves a rate. The Payment trigger
// handles the first attempt. This job only revisits eligible unsnapshotted movements.
public without sharing class FcosStaffPaymentRateReconciliation
        implements Schedulable, Database.Batchable<SObject>, Database.AllowsCallouts {
    private static Boolean authorized() {
        return FcosStaffPaymentFxService.enabled()
            && FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement');
    }

    public void execute(SchedulableContext context) {
        if (!authorized()) return;
        List<AsyncApexJob> active = [
            SELECT Id FROM AsyncApexJob WHERE ApexClass.Name = 'FcosStaffPaymentRateReconciliation'
            AND JobType = 'BatchApex' AND Status IN ('Holding','Queued','Preparing','Processing') LIMIT 1
        ];
        if (active.isEmpty() && start(null).iterator().hasNext()) Database.executeBatch(this, 70);
    }

    public Database.QueryLocator start(Database.BatchableContext context) {
        if (!authorized()) return Database.getQueryLocator([SELECT Id FROM Payment__c WHERE Id = null]);
        String basis = FcosTradeValuation.CASH_BASIS;
        return Database.getQueryLocator([
            SELECT Id FROM Payment__c
            WHERE Staff_Cash_Recorded__c = true AND FX_Valuation_Basis__c = :basis
              AND Payment_Date_USD__c = null AND Cash_Event__c = null AND Remittance__c = null
              AND FX_Native_Currency__c IN ('EUR','HKD')
            WITH SYSTEM_MODE ORDER BY Date__c, FX_Native_Currency__c, Id
        ]);
    }

    public void execute(Database.BatchableContext context, List<SObject> batch) {
        if (!authorized()) return;
        Set<Id> ids = new Set<Id>();
        for (SObject record : batch) ids.add(record.Id);
        FcosStaffPaymentFxService.valuePending(ids);
    }

    public void finish(Database.BatchableContext context) {}
}
