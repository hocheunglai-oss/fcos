public class PaidAmountService {
    public static void recalculateInvoiceAmount(List<Id> invoiceIds){
        String stemChargeRecordTypeId = Schema.SObjectType.STEM_Extra_Cost__c.getRecordTypeInfosByName().get('STEM Charge').getRecordTypeId();
        Id receivableRecordTypeId = Schema.SObjectType.Payment__c.getRecordTypeInfosByName().get('Receivable').getRecordTypeId();
        Id bankChargeRecordTypeId = Schema.SObjectType.Payment__c.getRecordTypeInfosByName().get('Bank Charge').getRecordTypeId();
        Id writeOffRecordTypeId = Schema.SObjectType.Payment__c.getRecordTypeInfosByName().get('Write Off').getRecordTypeId();
        List<STEM_Line_Item__c> stemLineItems = [SELECT Id, STEM__c, STEM__r.Total__c, Total_Price__c, Buyer_Invoice__c
                                                 FROM STEM_Line_Item__c WHERE Buyer_Invoice__c IN: invoiceIds AND Cancelled__c = false];
        List<STEM_Extra_Cost__c> stemExtraCosts = [SELECT Id, STEM__c, STEM__r.Total__c, Line_Total__c, Buyer_Invoice__c
                                                   FROM STEM_Extra_Cost__c WHERE Buyer_Invoice__c IN: invoiceIds AND Cancelled__c = false];
        List<Invoice__c> recalculated = new List<Invoice__c>();
        for (Invoice__c invoice : [SELECT Id, Document_Currency__c, Document_FX_Side__c, Document_FX_Confirmed_At__c,
                Document_FX_Fingerprint__c, Final_Of_Proforma__c, Reissue_Of_Invoice__c, Original_Invoice__c,
                FX_Valuation_Basis__c, FX_Native_Currency__c, FX_Valuation_Date__c, Document_Native_Amount__c,
                Legacy_USD_Charge_Proof__c, Amount__c, Exported__c, Is_CSV_Info_Changed__c
                FROM Invoice__c WHERE Id IN :invoiceIds]) {
            // Reviewed proformas may have a finalized snapshot without an FX side or linked source lines.
            if (FcosTradeDocumentService.isManagedDocument(invoice)
                || FcosTradeDocumentValuationV2.hasEvidence(invoice)) continue;
            Decimal oldInvoiceAmount = invoice.Amount__c;
            invoice.Amount__c = 0;
            for(STEM_Line_Item__c stemLineItem: stemLineItems){
                if(stemLineItem.Buyer_Invoice__c == invoice.Id){
                    invoice.Amount__c += stemLineItem.Total_Price__c;
                }
            }
            for(STEM_Extra_Cost__c stemExtraCost: stemExtraCosts){
                if(stemExtraCost.Buyer_Invoice__c == invoice.Id){
                    invoice.Amount__c += stemExtraCost.Line_Total__c;
                }
            }
            if(invoice.Exported__c && invoice.Amount__c != oldInvoiceAmount){
                invoice.Is_CSV_Info_Changed__c = true;
            }
            recalculated.add(invoice);
        }

        if (recalculated.isEmpty()) return;
        Boolean priorAvoidInvoiceFiring = ContextManager.avoidInvoiceFiring;
        ContextManager.avoidInvoiceFiring = true;
        try {
            update recalculated;
        } finally {
            ContextManager.avoidInvoiceFiring = priorAvoidInvoiceFiring;
        }
    }

    public static void updatePaidAmount(Set<Id> invoiceIds) {
        List<Commission_Invoice__c> invoicesToUpdate = new List<Commission_Invoice__c>();

        Map<Id, Decimal> invoicePaymentSums = new Map<Id, Decimal>();

        for (AggregateResult aggregateResult : [
                SELECT Commission_Invoice__c, SUM(Amount__c) totalPaid
                FROM Payment__c
                WHERE Commission_Invoice__c IN :invoiceIds
                GROUP BY Commission_Invoice__c
        ]) {
            invoicePaymentSums.put((Id) aggregateResult.get('Commission_Invoice__c'), (Decimal) aggregateResult.get('totalPaid'));
        }

        for (Commission_Invoice__c invoice : [
                SELECT Id, Paid_Amount__c
                FROM Commission_Invoice__c
                WHERE Id IN :invoiceIds
        ]) {
            Decimal paidAmount = invoicePaymentSums.containsKey(invoice.Id) ? invoicePaymentSums.get(invoice.Id) : 0;
            invoice.Paid_Amount__c = paidAmount;
            invoicesToUpdate.add(invoice);
        }

        if (!invoicesToUpdate.isEmpty()) {
            update invoicesToUpdate;
        }
    }
}
