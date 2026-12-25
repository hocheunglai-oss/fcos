@IsTest
private class FcosStaffPaymentFxServiceTest {
    private static final String FINANCE = 'Staff Payment Finance Test';
    private static final String REPORTER = 'Staff Payment Reporter Test';
    private static final String STANDARD = 'Staff Payment Standard Test';
    private static final String RATE_ID = '11111111-1111-4111-8111-111111111111';
    private static final Date PAYMENT_DATE = Date.newInstance(2026,11,29);

    @TestSetup static void fixtures() {
        Id minimum = [SELECT Id FROM Profile WHERE Name='Minimum Access - Salesforce' LIMIT 1].Id;
        User finance = makeActor('fxpayfin',FINANCE,UserInfo.getProfileId());
        User reporter = makeActor('fxpayrpt',REPORTER,minimum);
        User standard = makeActor('fxpayusr',STANDARD,minimum);
        insert new List<User>{finance,reporter,standard};
        Map<String,Id> sets = new Map<String,Id>();
        for (PermissionSet permission : [SELECT Id,Name FROM PermissionSet
            WHERE Name IN ('Fcos_Trading_FX_Settlement','Fcos_Trading_FX_Cash_Report_Reader')]) sets.put(permission.Name,permission.Id);
        insert new List<PermissionSetAssignment>{
            new PermissionSetAssignment(AssigneeId=finance.Id,PermissionSetId=sets.get('Fcos_Trading_FX_Settlement')),
            new PermissionSetAssignment(AssigneeId=reporter.Id,PermissionSetId=sets.get('Fcos_Trading_FX_Cash_Report_Reader'))
        };
        System.runAs(finance) {
            Fcos_Trading_FX_Setting__c setting = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            setting.SetupOwnerId = UserInfo.getOrganizationId();
            setting.Valuation_V2_Enabled__c = true;
            setting.Staff_Payment_FX_Enabled__c = true;
            upsert setting;
            TestDataFactory.prepareDataForNominationConfirmationFlow();
        }
    }

    private static User makeActor(String alias, String name, Id profileId) {
        return new User(Alias=alias,LastName=name,Email=alias+'@example.invalid',
            Username=alias+'.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8',LanguageLocaleKey='en_US',LocaleSidKey='en_US',TimeZoneSidKey='Asia/Hong_Kong',ProfileId=profileId);
    }

    private static User actor(String name) {
        return [SELECT Id FROM User WHERE LastName=:name LIMIT 1];
    }

    private static Payment__c payment(String type, String currencyCode, Decimal amount, String reference) {
        STEM__c stem = [SELECT Id,Account__c FROM STEM__c LIMIT 1];
        Payment__c row = new Payment__c(RecordTypeId=Payment__c.SObjectType.getDescribe().getRecordTypeInfosByDeveloperName().get(type).getRecordTypeId(),
            STEM__c=stem.Id,Account__c=stem.Account__c,Date__c=PAYMENT_DATE,
            Bank__c='UBS',Reference__c=reference,FX_Native_Currency__c=currencyCode,Payment_Native_Amount__c=amount);
        if (Payment__c.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) row.put('CurrencyIsoCode','USD');
        return row;
    }

    private class Rates implements HttpCalloutMock {
        private Boolean pending;
        private Rates(Boolean pending) { this.pending = pending; }
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> payload = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('valuation',payload.get('purpose'));
            System.assertEquals('2026-11-29',payload.get('valuationDate'));
            String pair = (String)payload.get('pair');
            System.assert(new Set<String>{'EUR/USD','USD/HKD'}.contains(pair));
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true,'version'=>2,'purpose'=>'valuation','environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'),'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>pair,'valuationDate'=>payload.get('valuationDate'),
                'rate'=>pending ? null : new Map<String,Object>{'rateId'=>RATE_ID,'rate'=>pair == 'EUR/USD' ? '1.25' : '7.8',
                    'effectiveFrom'=>'2026-11-28','effectiveTo'=>'2026-12-01'}
            }));
            return response;
        }
    }

    @IsTest static void accountingCurrencyRequiresUsdInBothSalesforceSchemaShapes() {
        System.assert(FcosStaffPaymentFxService.usdAccountingCurrency(true,'USD','GBP'));
        System.assertEquals(false,FcosStaffPaymentFxService.usdAccountingCurrency(true,'EUR','USD'));
        System.assert(FcosStaffPaymentFxService.usdAccountingCurrency(false,null,'USD'));
        System.assertEquals(false,FcosStaffPaymentFxService.usdAccountingCurrency(false,null,'HKD'));
        System.assertEquals(false,FcosStaffPaymentFxService.usdAccountingCurrency(false,null,null));
    }

    @IsTest static void usdPreservesLegacyDefaultsAndPreventsDuplicateMovement() {
        System.runAs(actor(FINANCE)) {
            Payment__c row = payment('Receivable','USD',null,'usd-once');
            row.Amount__c = 50;
            insert row;
            Payment__c saved = [SELECT RecordTypeId,Payment_Currency__c,Amount__c,Payment_Date_USD__c,Payment_Native_Amount__c,
                Payment_FX_Revision__c,Staff_Cash_Recorded__c FROM Payment__c WHERE Id=:row.Id];
            System.assertEquals('USD',saved.Payment_Currency__c);
            System.assertEquals(50,saved.Payment_Native_Amount__c);
            System.assertEquals(50,saved.Amount__c);
            System.assertEquals(50,saved.Payment_Date_USD__c);
            System.assertEquals(null,saved.Payment_FX_Revision__c);
            System.assert(saved.Staff_Cash_Recorded__c);
            Payment__c duplicate = payment('Receivable','USD',50,'USD-ONCE');
            System.assertEquals(false,Database.insert(duplicate,false).isSuccess());
            System.assertEquals(false,Database.update(new Payment__c(Id=row.Id,Date__c=PAYMENT_DATE.addDays(-1)),false).isSuccess());
            System.assertEquals(false,Database.update(new Payment__c(Id=row.Id,Payment_Date_USD__c=100),false).isSuccess());
            System.assertEquals(false,Database.delete(row,false).isSuccess());
        }
    }

    @IsTest static void groupedRemittanceAppearsOnceAndKeepsRefundSign() {
        Id headerId, refundId;
        System.runAs(actor(FINANCE)) {
            Payment__c header = payment('Receivable_Remittance','EUR',100,'grouped');
            Payment__c refund = payment('Payable_Remittance','HKD',-780,'refund');
            Test.setMock(HttpCalloutMock.class,new Rates(false));
            Test.startTest();
            insert new List<Payment__c>{header,refund};
            System.assertEquals(1,Limits.getQueueableJobs(),'The two new remittances share one valuation job.');
            headerId = header.Id;
            refundId = refund.Id;
            Payment__c item1 = payment('Receivable','EUR',45,null);
            item1.Remittance__c = headerId;
            item1.Amount__c = 55;
            Payment__c item2 = payment('Receivable','EUR',55,null);
            item2.Remittance__c = headerId;
            item2.Amount__c = 65;
            insert new List<Payment__c>{item1,item2};
            Test.stopTest();
            List<Payment__c> children = [SELECT Staff_Cash_Sequence__c,Payment_Date_USD__c,Amount__c
                FROM Payment__c WHERE Remittance__c=:headerId ORDER BY Staff_Cash_Sequence__c];
            System.assertEquals(2,children.size());
            System.assertEquals(1,children[0].Staff_Cash_Sequence__c);
            System.assertEquals(2,children[1].Staff_Cash_Sequence__c);
            System.assertEquals(null,children[0].Payment_Date_USD__c);
            System.assertEquals(55,children[0].Amount__c);
            Payment__c bank = [SELECT Date__c,Staff_Cash_Recorded__c,Amount__c,Payment_Native_Amount__c,Payment_Date_USD__c,Payment_FX_Revision__c,
                Payment_FX_Effective_From__c,Payment_FX_Effective_To__c FROM Payment__c WHERE Id=:headerId];
            System.assertEquals(120,bank.Amount__c);
            System.assertEquals(100,bank.Payment_Native_Amount__c);
            System.assertEquals(PAYMENT_DATE,bank.Date__c);
            System.assert(bank.Staff_Cash_Recorded__c);
            List<AsyncApexJob> jobs = [SELECT Status,NumberOfErrors FROM AsyncApexJob
                WHERE JobType='Queueable' AND CreatedById=:UserInfo.getUserId()];
            System.assertEquals(125,bank.Payment_Date_USD__c,'Group valuation job status: '+JSON.serialize(jobs));
            System.assertEquals(RATE_ID,bank.Payment_FX_Revision__c);
            System.assertEquals(PAYMENT_DATE.addDays(-1),bank.Payment_FX_Effective_From__c);
            System.assertEquals(Date.newInstance(2026,12,1),bank.Payment_FX_Effective_To__c);
            System.assertEquals(-100,[SELECT Payment_Date_USD__c FROM Payment__c WHERE Id=:refundId].Payment_Date_USD__c);
            Payment__c extra = payment('Receivable','EUR',1,null);
            extra.Remittance__c = headerId;
            Payment__c ordinary = payment('Receivable',null,null,null);
            ordinary.Amount__c = 1;
            ordinary.Remittance__c = headerId;
            System.assertEquals(false,Database.insert(extra,false).isSuccess());
            System.assertEquals(false,Database.insert(ordinary,false).isSuccess());
        }
        System.runAs(actor(REPORTER)) {
            System.assertEquals(false,Payment__c.SObjectType.getDescribe().isAccessible());
            List<Object> records = (List<Object>)readReport(new Map<String,String>{
                'fromDate'=>'2026-11-29','toDate'=>'2026-11-29'
            },200).get('records');
            System.assertEquals(2,records.size(),'Both cross-owner bank movements appear once.');
            Map<String,Map<String,Object>> byId = new Map<String,Map<String,Object>>();
            for (Object item : records) {
                Map<String,Object> evidence = (Map<String,Object>)item;
                byId.put((String)evidence.get('Id'),evidence);
                System.assertEquals(false,evidence.containsKey('Account__c'));
                System.assertEquals(false,evidence.containsKey('STEM__c'));
                System.assertEquals(false,evidence.containsKey('Reference__c'));
            }
            System.assertEquals(125,Decimal.valueOf((String)byId.get(String.valueOf(headerId)).get('Payment_Date_USD__c')));
            System.assertEquals(-100,Decimal.valueOf((String)byId.get(String.valueOf(refundId)).get('Payment_Date_USD__c')));
            readReport(new Map<String,String>{'fromDate'=>'2026-11-29','toDate'=>'2026-11-29','rowId'=>String.valueOf(headerId)},400);
            readReport(new Map<String,String>{'fromDate'=>'2025-11-29','toDate'=>'2026-11-29'},400);
            readReport(new Map<String,String>{'fromDate'=>'2026-02-30','toDate'=>'2026-11-29'},400);
        }
        System.runAs(actor(STANDARD)) { readReport(new Map<String,String>{'fromDate'=>'2026-11-29','toDate'=>'2026-11-29'},403); }
        System.runAs(actor(FINANCE)) { readReport(new Map<String,String>{'fromDate'=>'2026-11-29','toDate'=>'2026-11-29'},403); }
    }

    @IsTest static void unavailableRateStaysPendingAndEarlierRowsAreUntouched() {
        System.runAs(actor(FINANCE)) {
            Payment__c earlier = payment('Receivable',null,null,'ordinary-payment');
            earlier.Amount__c = 16;
            insert earlier;
            Payment__c receipt = payment('Receivable','EUR',100,'pending-payment');
            Test.setMock(HttpCalloutMock.class,new Rates(true));
            Test.startTest();
            insert receipt;
            Test.stopTest();
            Set<Id> rows = new Set<Id>{earlier.Id,receipt.Id};
            Map<Id,Payment__c> stored = new Map<Id,Payment__c>([
                SELECT Staff_Cash_Recorded__c,Date__c,Payment_FX_Revision__c,Payment_Date_USD__c,
                    Payment_Native_Amount__c,Amount__c FROM Payment__c WHERE Id IN :rows
            ]);
            System.assertEquals(false,stored.get(earlier.Id).Staff_Cash_Recorded__c);
            System.assertEquals(16,stored.get(earlier.Id).Amount__c);
            System.assertEquals(null,stored.get(receipt.Id).Payment_Date_USD__c);
            System.assertEquals(null,stored.get(receipt.Id).Payment_FX_Revision__c);
            System.assertEquals(PAYMENT_DATE,stored.get(receipt.Id).Date__c);
            System.assertEquals(100,stored.get(receipt.Id).Payment_Native_Amount__c);
        }
    }

    @IsTest static void approvedRateCompletesPendingPaymentWithoutAnotherStaffSave() {
        System.runAs(actor(FINANCE)) {
            Payment__c receipt = payment('Receivable','HKD',780,'approved-after-receipt');
            Boolean previous = ContextManager.avoidPaymentFiring;
            ContextManager.avoidPaymentFiring = true;
            try { insert receipt; }
            finally { ContextManager.avoidPaymentFiring = previous; }
            System.assertEquals(null, [SELECT Payment_Date_USD__c FROM Payment__c WHERE Id=:receipt.Id].Payment_Date_USD__c);
            System.assert(new FcosStaffPaymentRateReconciliation().start(null).iterator().hasNext());
            Test.setMock(HttpCalloutMock.class,new Rates(false));
            Test.startTest();
            Database.executeBatch(new FcosStaffPaymentRateReconciliation(), 70);
            Test.stopTest();
            Payment__c valued = [SELECT Date__c,Payment_Native_Amount__c,Payment_Date_USD__c,Payment_FX_Revision__c
                FROM Payment__c WHERE Id=:receipt.Id];
            System.assertEquals(PAYMENT_DATE,valued.Date__c);
            System.assertEquals(780,valued.Payment_Native_Amount__c);
            System.assertEquals(100,valued.Payment_Date_USD__c);
            System.assertEquals(RATE_ID,valued.Payment_FX_Revision__c);
            System.assertEquals(false,new FcosStaffPaymentRateReconciliation().start(null).iterator().hasNext());
        }
    }

    @IsTest static void reporterCannotRunValuationSweep() {
        Payment__c pending;
        System.runAs(actor(FINANCE)) {
            pending = payment('Receivable','HKD',780,'reporter-cannot-value');
            Boolean previous = ContextManager.avoidPaymentFiring;
            ContextManager.avoidPaymentFiring = true;
            try { insert pending; }
            finally { ContextManager.avoidPaymentFiring = previous; }
        }
        Integer before = [SELECT COUNT() FROM AsyncApexJob WHERE ApexClass.Name='FcosStaffPaymentRateReconciliation'];
        System.runAs(actor(REPORTER)) {
            System.assertEquals(false,FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement'));
            FcosStaffPaymentRateReconciliation sweep = new FcosStaffPaymentRateReconciliation();
            System.assertEquals(false,sweep.start(null).iterator().hasNext());
            sweep.execute((SchedulableContext)null);
            sweep.execute(null,new List<SObject>{pending});
        }
        System.assertEquals(before,[SELECT COUNT() FROM AsyncApexJob WHERE ApexClass.Name='FcosStaffPaymentRateReconciliation']);
        System.assertEquals(null,[SELECT Payment_Date_USD__c FROM Payment__c WHERE Id=:pending.Id].Payment_Date_USD__c);
    }

    @IsTest static void retiresOnlyNewNativeCashWhileStaffEntryIsOn() {
        System.runAs(actor(FINANCE)) {
            FcosStaffPaymentFxService.requireLegacyCapture(true);
            try {
                FcosTradeCashService.previewV2Cash(null);
                System.assert(false,'An old action must decline new cash before looking up its rate.');
            } catch (AuraHandledException expected) {
                System.assert(expected.getMessage().contains('existing Payment'));
            }
            Fcos_Trading_FX_Setting__c settings = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            settings.Staff_Payment_FX_Enabled__c = false;
            update settings;
            FcosStaffPaymentFxService.requireLegacyCapture(false);
        }
    }

    private static Map<String,Object> readReport(Map<String,String> params, Integer status) {
        RestRequest request = new RestRequest();
        request.requestURI = '/services/apexrest/fcos/trade-fx/staff-payment-report';
        request.httpMethod = 'GET';
        for (String key : params.keySet()) request.addParameter(key,params.get(key));
        RestContext.request = request;
        RestContext.response = new RestResponse();
        Integer dml = Limits.getDmlStatements();
        FcosStaffPaymentReportRest.report();
        System.assertEquals(dml,Limits.getDmlStatements());
        System.assertEquals(status,RestContext.response.statusCode);
        return (Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
    }
}
