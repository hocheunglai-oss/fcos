@IsTest
private class FcosBuyerInvoicePdfV2Test {
    private static Invoice__c sample() {
        return new Invoice__c(Id = (Id)(Invoice__c.SObjectType.getDescribe().getKeyPrefix() + '000000000001'), Name = 'INV-1',
            FX_Valuation_Basis__c = 'invoice-date-v2', FX_Native_Currency__c = 'EUR',
            Invoice_Date__c = Date.today(), FX_Valuation_Date__c = Date.today(),
            Document_FX_Confirmed_At__c = System.now(), Document_FX_Fingerprint__c = 'reviewed',
            Document_FX_Side__c = (Id)(Trade_Currency_Side__c.SObjectType.getDescribe().getKeyPrefix() + '000000000001'), Proforma__c = false, Deprecated__c = false);
    }
    @IsTest static void onlyConfirmedFinalV2Passes() {
        for (String currencyCode : new List<String>{'USD', 'EUR', 'HKD'}) {
            Invoice__c invoice = sample(); invoice.FX_Native_Currency__c = currencyCode;
            FcosBuyerInvoicePdfV2.requireFinalV2(invoice);
        }
        for (String drift : new List<String>{'basis','currency','date','confirmation','fingerprint','side','proforma','deprecated'}) {
            Invoice__c invoice = sample();
            if (drift == 'basis') invoice.FX_Valuation_Basis__c = null;
            if (drift == 'currency') invoice.FX_Native_Currency__c = 'GBP';
            if (drift == 'date') invoice.FX_Valuation_Date__c = invoice.Invoice_Date__c.addDays(-1);
            if (drift == 'confirmation') invoice.Document_FX_Confirmed_At__c = null;
            if (drift == 'fingerprint') invoice.Document_FX_Fingerprint__c = null;
            if (drift == 'side') invoice.Document_FX_Side__c = null;
            if (drift == 'proforma') invoice.Proforma__c = true;
            if (drift == 'deprecated') invoice.Deprecated__c = true;
            Boolean rejected = false;
            try { FcosBuyerInvoicePdfV2.requireFinalV2(invoice); }
            catch (FcosBuyerInvoicePdfV2.PdfException expected) { rejected = true; }
            System.assert(rejected, drift + ' must not render as a final V2 invoice');
        }
    }
    @IsTest static void legacyUsdProofRequiresExactHeader() {
        String digest = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        Invoice__c invoice = new Invoice__c(Id=(Id)(Invoice__c.SObjectType.getDescribe().getKeyPrefix()+'000000000001'),
            Name='INV', Invoice_Date__c=Date.today(), Amount__c=12.5, Document_Currency__c='USD',
            Document_FX_Confirmed_At__c=System.now(), Document_FX_Fingerprint__c=digest,
            Legacy_USD_Charge_Proof__c=digest);
        FcosBuyerInvoicePdfV2.requireFinalV2(invoice);
        for (String drift : new List<String>{'proof','basis','side','rate','amount','native','credit'}) {
            Invoice__c bad = invoice.clone(true, true, false, false);
            if (drift == 'proof') bad.Legacy_USD_Charge_Proof__c = 'other';
            if (drift == 'basis') bad.FX_Valuation_Basis__c = 'invoice-date-v2';
            if (drift == 'side') bad.Document_FX_Side__c = (Id)(Trade_Currency_Side__c.SObjectType.getDescribe().getKeyPrefix()+'000000000001');
            if (drift == 'rate') bad.Document_FX_Rate__c = 1.2;
            if (drift == 'amount') bad.Amount__c = 0;
            if (drift == 'native') bad.Document_Native_Amount__c = 12.5;
            if (drift == 'credit') bad.Original_Invoice__c = invoice.Id;
            Boolean rejected = false;
            try { FcosBuyerInvoicePdfV2.requireFinalV2(bad); } catch (FcosBuyerInvoicePdfV2.PdfException expected) { rejected = true; }
            System.assert(rejected, drift + ' must not be accepted');
        }
    }
}
