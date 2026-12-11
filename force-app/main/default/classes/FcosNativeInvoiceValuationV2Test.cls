@IsTest
private class FcosNativeInvoiceValuationV2Test {
    private static void check(String currencyCode, Decimal rate, Decimal nativeTotal, Decimal usd) {
        Date day=Date.newInstance(2026,11,30);
        Invoice__c invoice=new Invoice__c(Invoice_Date__c=day,Amount__c=usd,Document_Currency__c='USD',
            FX_Valuation_Basis__c='invoice-date-v2',FX_Native_Currency__c=currencyCode,FX_Valuation_Date__c=day,
            Document_Native_Amount__c=nativeTotal,Document_FX_Rate__c=rate,
            Document_FX_Revision__c=rate==null?null:'approved',Document_FX_Confirmed_At__c=System.now(),
            Document_Presentation_JSON__c=JSON.serialize(new Map<String,String>{'version'=>'1','legalEntity'=>'Synthetic entity',
                'buyerName'=>'Synthetic buyer','beneficiaryBank'=>'Synthetic bank','accountNumber'=>'SYNTHETIC'}),
            Document_FX_Side__c=(Id)(Trade_Currency_Side__c.SObjectType.getDescribe().getKeyPrefix()+'000000000001'),Document_FX_Fingerprint__c='verified');
        Trade_Document_Line__c line=new Trade_Document_Line__c(Currency__c='USD',FX_Valuation_Basis__c='invoice-date-v2',
            FX_Native_Currency__c=currencyCode,FX_Valuation_Date__c=day,FX_Rate__c=rate,
            FX_Revision__c=rate==null?null:'approved',Native_Amount__c=nativeTotal,Accounting_USD__c=usd,
            Quantity__c=1,Native_Unit_Price__c=nativeTotal,Pricing_Mode__c='Unit',Description__c='Synthetic');
        FcosNativeInvoiceController rendered = new FcosNativeInvoiceController(invoice,new List<Trade_Document_Line__c>{line});
        System.assertEquals(1,rendered.lines.size());
        System.assertEquals(currencyCode,rendered.currencyCode);
        System.assertEquals(currencyCode=='HKD',rendered.isHkd);
        System.assertEquals(currencyCode!='USD',rendered.isForeign);
        System.assertEquals(currencyCode=='EUR'?'USD per EUR':'HKD per USD',rendered.rateLabel);
        System.assertEquals(String.valueOf(nativeTotal.setScale(2)),rendered.nativeTotal);
        System.assertEquals(String.valueOf(usd.setScale(2)),rendered.accountingTotal);
        System.assertEquals(rate==null?'':String.valueOf(rate.setScale(6)),rendered.companyRate);
        System.assertEquals('INVOICE',rendered.title);
        System.assertEquals(false,rendered.isProforma);
        System.assertEquals(false,rendered.finalFromProforma);
        System.assertEquals(null,rendered.proformaReference);
        System.assertEquals(false,rendered.showDeposit);
        System.assertEquals(null,rendered.depositDueDate);
        System.assertEquals('',rendered.depositRequested);
        System.assertEquals('',rendered.depositUsdEquivalent);
        System.assert(rendered.depositDisclosure.contains('gross invoice'));
        System.assertEquals('Synthetic buyer',rendered.presentation.get('buyerName'));
        System.assertEquals(day,rendered.invoice.Invoice_Date__c);
        line.FX_Native_Currency__c='JPY';
        try { FcosNativeInvoiceController.project(invoice,new List<Trade_Document_Line__c>{line}); System.assert(false,'Mismatch must fail'); }
        catch (FcosNativeInvoiceController.NativeInvoiceException expected) { System.assert(expected.getMessage().contains('currency')); }
    }
    @IsTest static void projectsCurrencyAndChecksEvidence() {
        check('EUR',1.1,90.05,99.06);
        check('HKD',7.8,780,100);
        check('USD',null,100,100);
    }
    @IsTest static void rendersLegacyUsdProofFromVerifiedConvertedLine() {
        Date day = Date.newInstance(2026, 12, 3);
        String proof = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        FcosTradeValuation.ApprovedRate eur = new FcosTradeValuation.ApprovedRate('EUR/USD','rate',1.25,day,day);
        FcosTradeChargeInvoiceFx.Result conversion = FcosTradeChargeInvoiceFx.convert('EUR',10,'USD',day,eur,null);
        Invoice__c doc = new Invoice__c(Invoice_Date__c=day,Amount__c=12.50,Document_Currency__c='USD',
            Document_FX_Confirmed_At__c=System.now(),Document_FX_Fingerprint__c=proof,Legacy_USD_Charge_Proof__c=proof);
        Trade_Document_Line__c line = new Trade_Document_Line__c(Currency__c='USD',FX_Valuation_Basis__c='invoice-date-v2',
            FX_Native_Currency__c='USD',FX_Valuation_Date__c=day,Native_Amount__c=12.50,Accounting_USD__c=12.50,
            Pricing_Mode__c='ConvertedCharge',Charge_Conversion__c=JSON.serialize(conversion),Description__c='Charge');
        Trade_Document_Line__c ordinary = new Trade_Document_Line__c(Currency__c='USD',FX_Valuation_Basis__c='invoice-date-v2',
            FX_Native_Currency__c='USD',FX_Valuation_Date__c=day,Native_Amount__c=45.126,Accounting_USD__c=45.13,
            Pricing_Mode__c='ExistingUSD',Description__c='Fuel');
        doc.Amount__c=57.63;
        List<Trade_Document_Line__c> lines = new List<Trade_Document_Line__c>{ordinary,line};
        List<FcosNativeInvoiceController.DisplayLine> projected = FcosNativeInvoiceController.project(doc,lines);
        System.assertEquals('45.13',projected[0].amount);
        System.assertEquals('12.50',projected[1].amount);
        line.Native_Amount__c=12.49;
        try { FcosNativeInvoiceController.project(doc,lines); System.assert(false,'Tampered evidence must fail'); }
        catch (FcosTradeDocumentLineService.LineValuationException expected) { }
        line.Native_Amount__c=12.50;
        line.FX_Valuation_Date__c=day.addDays(-1);
        try { FcosNativeInvoiceController.project(doc,lines); System.assert(false,'Wrong date must fail'); }
        catch (FcosNativeInvoiceController.NativeInvoiceException expected) { }
    }
}
