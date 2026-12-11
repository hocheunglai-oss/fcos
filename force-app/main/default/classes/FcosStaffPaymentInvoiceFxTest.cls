@IsTest
private class FcosStaffPaymentInvoiceFxTest {
    private static final Date INVOICE_DATE = Date.newInstance(2026,11,30);
    private static final Date PAYMENT_DATE = INVOICE_DATE.addDays(1);
    private static final String INVOICE_RATE = '11111111-1111-4111-8111-111111111111';
    private static final String PAYMENT_RATE = '22222222-2222-4222-8222-222222222222';

    @TestSetup static void fixture() { FcosBuyerInvoiceForeignV2Fixtures.fixture('EUR',true); }

    private class Rates implements HttpCalloutMock {
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> body = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            String pair = (String)body.get('pair');
            String dateText = (String)body.get('valuationDate');
            Boolean invoice = dateText == String.valueOf(INVOICE_DATE);
            System.assertEquals('EUR/USD',pair);
            System.assert(invoice || dateText == String.valueOf(PAYMENT_DATE));
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true,'version'=>2,'purpose'=>'valuation','environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'),'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>pair,'valuationDate'=>dateText,'rate'=>new Map<String,Object>{
                    'rateId'=>invoice ? INVOICE_RATE : PAYMENT_RATE,'rate'=>invoice ? '1.25' : '1.2',
                    'effectiveFrom'=>dateText,'effectiveTo'=>dateText
                }
            }));
            return response;
        }
    }

    @IsTest static void invoiceCarryingValueDoesNotChangeWhenItsPaymentHasADifferentRate() {
        User actor = [SELECT Id FROM User WHERE LastName='Foreign buyer invoice v2' LIMIT 1];
        STEM_Line_Item__c source = [SELECT Id,STEM__c,STEM__r.Account__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            Test.setMock(HttpCalloutMock.class,new Rates());
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Request request = new FcosBuyerInvoiceValuationV2.Request();
            request.stemId=source.STEM__c;
            request.lineIds=new List<Id>{source.Id};
            request.invoiceDate=INVOICE_DATE;
            request.deliveryDate=INVOICE_DATE.addDays(-1);
            request.invoiceDueDate=INVOICE_DATE.addDays(30);
            FcosBuyerInvoiceValuationV2.Review review = FcosBuyerInvoiceValuationV2.review(request);
            Id invoiceId = FcosBuyerInvoiceValuationV2.record(request,review.fxFingerprint,review.intentFingerprint,
                '00000000-abcd-4123-8123-000000000115');
            System.assertNotEquals(null,FcosBuyerInvoicePdfV2.attach(invoiceId));
            Fcos_Trading_FX_Setting__c setting = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            setting.Staff_Payment_FX_Enabled__c = true;
            update setting;
            Id receivable = Payment__c.SObjectType.getDescribe().getRecordTypeInfosByDeveloperName().get('Receivable').getRecordTypeId();
            Payment__c cash = new Payment__c(RecordTypeId=receivable,STEM__c=source.STEM__c,Account__c=source.STEM__r.Account__c,
                Buyer_Invoice__c=invoiceId,Date__c=PAYMENT_DATE,Bank__c='UBS',Reference__c='synthetic-EUR-payment',
                FX_Native_Currency__c='EUR',Payment_Native_Amount__c=review.nativeAmount);
            if (Payment__c.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) cash.put('CurrencyIsoCode','USD');
            insert cash;
            Test.stopTest();
            Payment__c captured = [SELECT Amount__c,Payment_Date_USD__c,Payment_FX_Revision__c FROM Payment__c WHERE Id=:cash.Id];
            Invoice__c invoice = [SELECT Amount__c,FX_Valuation_Date__c,Document_FX_Revision__c FROM Invoice__c WHERE Id=:invoiceId];
            Decimal settlementUsd = (review.nativeAmount * 1.2).setScale(2,RoundingMode.HALF_UP);
            System.assertEquals(review.accountingUsd,captured.Amount__c);
            System.assertEquals(review.accountingUsd,invoice.Amount__c);
            System.assertEquals(INVOICE_DATE,invoice.FX_Valuation_Date__c);
            System.assertEquals(INVOICE_RATE,invoice.Document_FX_Revision__c);
            System.assertEquals(settlementUsd,captured.Payment_Date_USD__c);
            System.assertEquals(PAYMENT_RATE,captured.Payment_FX_Revision__c);
            FcosTradePaidInvoiceReportV2.Result report = FcosTradePaidInvoiceReportV2Reader.report(source.STEM__c,invoiceId);
            System.assertEquals(1,report.cashLines.size());
            System.assertEquals(review.accountingUsd,report.invoiceUsdAmount);
            System.assertEquals(settlementUsd,report.cashUsdTotal);
            System.assertEquals(PAYMENT_DATE,report.cashLines[0].cashDate);
        }
    }
}
