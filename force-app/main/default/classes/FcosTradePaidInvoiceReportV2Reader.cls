/** Finance-only, scoped read adapter. This endpoint never mutates the cash ledger. */
public with sharing class FcosTradePaidInvoiceReportV2Reader {
    public class ReadException extends Exception {}
    private static final String STAFF_FIELDS ='Id,RecordType.DeveloperName,Account__c,Date__c,Amount__c,'
        +'Buyer_Invoice__c,Supplier_Invoice__c,Remittance__c,Cash_Event__c,Staff_Cash_Recorded__c,Staff_Cash_Sequence__c,'
        +'FX_Valuation_Basis__c,FX_Native_Currency__c,Payment_Native_Amount__c,Payment_Date_USD__c,Payment_FX_Rate__c,'
        +'Payment_FX_Revision__c,Payment_FX_Effective_From__c,Payment_FX_Effective_To__c';
    public static FcosTradePaidInvoiceReportV2.Result report(Id stemId, Id invoiceId) {
        FcosTradeCashService.requireV2Access();
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        if (invoiceId == null || (invoiceId.getSObjectType() != Invoice__c.SObjectType && invoiceId.getSObjectType() != Supplier_Invoice__c.SObjectType))
            throw new ReadException('The selected invoice is unavailable.');
        Boolean supplier = invoiceId.getSObjectType() == Supplier_Invoice__c.SObjectType;
        String objectName = supplier ? 'Supplier_Invoice__c' : 'Invoice__c';
        String scope = ' FROM '+objectName+' WHERE Id=:invoiceId AND STEM__c=:stemId';
        try {
            if (Database.query('SELECT Id'+scope, AccessLevel.USER_MODE).size() != 1)
                throw new ReadException('The selected invoice is unavailable.');
        } catch (QueryException ex) { throw new ReadException('The selected invoice is unavailable.'); }
        return new ScopedRead().read(stemId, invoiceId, supplier, objectName, scope);
    }
    private static FcosTradePaidInvoiceReportV2.Result withInvoice(FcosTradePaidInvoiceReportV2.Result report, SObject invoice, Boolean supplier) {
        report.invoiceDate=(Date)invoice.get('Invoice_Date__c');
        report.invoiceDirection=supplier?'Buy':'Sell';
        report.invoiceCurrencyCode=(String)invoice.get('FX_Native_Currency__c');
        report.invoiceNativeAmount=(Decimal)invoice.get('Document_Native_Amount__c');
        report.invoiceUsdAmount=(Decimal)invoice.get(supplier?'Invoice_Amount__c':'Amount__c');
        return report;
    }
    /** Runs only after permission and exact USER_MODE STEM and invoice checks. */
    private without sharing class ScopedRead {
        public FcosTradePaidInvoiceReportV2.Result read(Id stemId, Id invoiceId, Boolean supplier, String objectName, String scope) {
            String parent = supplier ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
            String fields = 'Id,STEM__c,STEM__r.Account__c,Document_FX_Side__c,FX_Native_Currency__c,FX_Valuation_Basis__c,Document_Native_Amount__c,'
                + 'Invoice_Date__c,FX_Valuation_Date__c,Proforma__c,'
                + (supplier ? 'Supplier__c,Invoice_Amount__c,Invoice_File__c,Original_Supplier_Invoice__c'
                    : 'Amount__c,File__c,Deprecated__c,Original_Invoice__c');
            List<SObject> invoices = Database.query('SELECT '+fields+scope, AccessLevel.SYSTEM_MODE);
            if (invoices.size()!=1) throw new ReadException('The selected invoice is unavailable.');
            SObject invoice=invoices[0];
            Id party = supplier ? (Id)invoice.get('Supplier__c') : (Id)invoice.getSObject('STEM__r').get('Account__c');
            String currencyCode = (String)invoice.get('FX_Native_Currency__c');
            if (!FcosTradeValuation.INVOICE_BASIS.equals((String)invoice.get('FX_Valuation_Basis__c')) || party==null
                || invoice.get('Invoice_Date__c')==null || invoice.get('Invoice_Date__c')!=invoice.get('FX_Valuation_Date__c')
                || invoice.get('Proforma__c')==true || (!supplier && invoice.get('Deprecated__c')==true)
                || invoice.get(supplier?'Original_Supplier_Invoice__c':'Original_Invoice__c')!=null
                || String.isBlank((String)invoice.get(supplier?'Invoice_File__c':'File__c'))
                || invoice.get('Document_FX_Side__c')==null || invoice.get('Document_Native_Amount__c')==null
                || invoice.get(supplier?'Invoice_Amount__c':'Amount__c')==null)
                throw new ReadException('Invoice evidence requires reconciliation.');
            String original = supplier ? 'Original_Supplier_Invoice__c' : 'Original_Invoice__c';
            if (!Database.query('SELECT Id FROM '+objectName+' WHERE '+original+'=:invoiceId LIMIT 1',AccessLevel.SYSTEM_MODE).isEmpty())
                throw new ReadException('Credit evidence requires reconciliation.');
            List<Payment__c> invoicePayments=Database.query('SELECT '+STAFF_FIELDS+' FROM Payment__c WHERE '+parent+'=:invoiceId ORDER BY Date__c,Id LIMIT 201',AccessLevel.SYSTEM_MODE);
            List<Trade_Cash_Allocation__c> invoiceRows=Database.query('SELECT Id,Cash_Event__c FROM Trade_Cash_Allocation__c WHERE '+parent+'=:invoiceId LIMIT 201',AccessLevel.SYSTEM_MODE);
            if (!invoicePayments.isEmpty()) {
                if (!invoiceRows.isEmpty()) throw new ReadException('Mixed payment and native cash evidence requires reconciliation.');
                return withInvoice(staffPayments(invoiceId,invoicePayments,invoice,party,supplier),invoice,supplier);
            }
            if (invoiceRows.size()>200) throw new ReadException('Invoice cash history is too large.');
            Set<Id> ids=new Set<Id>();
            for (Trade_Cash_Allocation__c row:invoiceRows) { if(row.Cash_Event__c==null) throw new ReadException('Incomplete cash history.'); ids.add(row.Cash_Event__c); }
            if(ids.isEmpty()) return withInvoice(FcosTradePaidInvoiceReportV2.project(String.valueOf(invoiceId),new List<FcosTradePaidInvoiceReportV2.EventEvidence>()),invoice,supplier);
            if (!Database.query('SELECT Id FROM Payment__c WHERE Cash_Event__c IN :ids LIMIT 1',AccessLevel.SYSTEM_MODE).isEmpty()
                || !Database.query('SELECT Id FROM Trade_Cash_Event__c WHERE Original_Cash_Event__c IN :ids LIMIT 1',AccessLevel.SYSTEM_MODE).isEmpty())
                throw new ReadException('Existing payment or refund evidence requires reconciliation.');
            List<Trade_Cash_Event__c> events=Database.query('SELECT Id,STEM__c,Party__c,Direction__c,Currency__c,Kind__c,Cash_USD_Amount__c,FX_Rate__c,FX_Revision__c,FX_Effective_At__c,Payment_Date__c,Bank__c,Bank_Currency__c,Bank_Native_Amount__c,Bank_Evidence__c,Trade_FX_Side__c,Original_Cash_Event__c,Operation_Id__c,Request_Fingerprint__c,FX_Valuation_Basis__c,FX_Native_Currency__c,Cash_Native_Amount__c FROM Trade_Cash_Event__c WHERE Id IN :ids AND STEM__c=:stemId ORDER BY Payment_Date__c ASC, Id ASC LIMIT 201',AccessLevel.SYSTEM_MODE);
            if(events.size()!=ids.size()) throw new ReadException('Incomplete cash event evidence.');
            List<Trade_Cash_Allocation__c> rows=Database.query('SELECT Id,Cash_Event__c,Buyer_Invoice__c,Supplier_Invoice__c,Payment__c,Kind__c,Reverses_Allocation__c,Event_Sequence__c,Operation_Id__c,Request_Fingerprint__c,FX_Valuation_Basis__c,FX_Native_Currency__c,Allocated_Native_Amount__c,Bank_Native_Allocation__c,Allocated_Cash_USD__c,Invoice_Carrying_USD__c,Settlement_FX_USD__c FROM Trade_Cash_Allocation__c WHERE Cash_Event__c IN :ids ORDER BY Event_Sequence__c ASC NULLS FIRST,Id ASC LIMIT 201',AccessLevel.SYSTEM_MODE);
            if(rows.size()>200 || rows.size()<invoiceRows.size()) throw new ReadException('Cash history is incomplete or too large.');
            Map<Id,Trade_Cash_Valuation__c> completions=FcosTradeCashStore.v2ReportCompletions(stemId,ids);
            Map<Id,FcosTradePaidInvoiceReportV2.EventEvidence> grouped=new Map<Id,FcosTradePaidInvoiceReportV2.EventEvidence>();
            List<FcosTradePaidInvoiceReportV2.EventEvidence> ordered = new List<FcosTradePaidInvoiceReportV2.EventEvidence>();
            for(Trade_Cash_Event__c e:events) {
                if(e.Kind__c!='Payment' || e.Original_Cash_Event__c!=null || e.Party__c!=party || e.Trade_FX_Side__c!=(Id)invoice.get('Document_FX_Side__c')
                    || e.Direction__c!=(supplier?'Buy':'Sell') || !FcosTradeValuation.CASH_BASIS.equals(e.FX_Valuation_Basis__c)
                    || e.FX_Native_Currency__c!=currencyCode || e.Currency__c!=currencyCode || e.Bank_Currency__c!=currencyCode
                    || e.Cash_Native_Amount__c==null || e.Bank_Native_Amount__c!=e.Cash_Native_Amount__c || e.Payment_Date__c==null
                    || String.isBlank(e.Bank__c) || String.isBlank(e.Bank_Evidence__c)
                    || (e.Cash_USD_Amount__c!=null && currencyCode!='USD' && (e.FX_Rate__c==null || e.FX_Rate__c<=0 || String.isBlank(e.FX_Revision__c)))
                    || String.isBlank(e.Operation_Id__c) || !Pattern.matches('[a-f0-9]{64}',e.Request_Fingerprint__c==null?'':e.Request_Fingerprint__c))
                    throw new ReadException('Cash event evidence requires reconciliation.');
                Trade_Cash_Valuation__c c=completions.get(e.Id); Decimal usd=e.Cash_USD_Amount__c;
                if(usd!=null && c!=null) throw new ReadException('Duplicate valuation evidence.');
                if(usd==null) {
                    FcosTradeCashValuationV2.pendingOriginalFingerprint(e);
                    if(c!=null) { if(c.Event_Key__c!=String.valueOf(e.Id)) throw new ReadException('Invalid valuation evidence.'); usd=FcosTradeCashValuationV2.storedCompletion(e,c).valuation.accountingUsd; }
                }
                FcosTradePaidInvoiceReportV2.EventEvidence item=new FcosTradePaidInvoiceReportV2.EventEvidence(); item.cashDate=e.Payment_Date__c;
                item.event=new FcosTradeCashAllocationHistoryV2.EventScope(); item.event.eventId=String.valueOf(e.Id);
                item.event.currencyCode=currencyCode; item.event.direction=e.Direction__c; item.event.nativeAmount=e.Cash_Native_Amount__c;
                item.event.paymentUsd=usd; item.event.completeHistory=true; item.event.serializedSequenceProven=true;
                item.rows=new List<FcosTradeCashAllocationHistoryV2.Row>(); grouped.put(e.Id,item); ordered.add(item);
            }
            Decimal nativeSum=0; Decimal carryingSum=0; Set<Id> found=new Set<Id>();
            for(Trade_Cash_Allocation__c a:rows) {
                if(a.Payment__c!=null || !FcosTradeValuation.CASH_BASIS.equals(a.FX_Valuation_Basis__c) || a.Event_Sequence__c==null
                    || a.Event_Sequence__c<1 || a.Event_Sequence__c>200 || String.isBlank(a.Operation_Id__c)
                    || !Pattern.matches('[a-f0-9]{64}',a.Request_Fingerprint__c==null?'':a.Request_Fingerprint__c)
                    || (a.Buyer_Invoice__c==null)==(a.Supplier_Invoice__c==null)) throw new ReadException('Allocation evidence requires reconciliation.');
                Id related=a.Buyer_Invoice__c==null?a.Supplier_Invoice__c:a.Buyer_Invoice__c;
                FcosTradeCashAllocationHistoryV2.Row row=new FcosTradeCashAllocationHistoryV2.Row(); row.id=String.valueOf(a.Id);
                row.eventId=String.valueOf(a.Cash_Event__c); row.invoiceId=String.valueOf(related); row.sequence=a.Event_Sequence__c.intValue();
                row.kind=a.Kind__c; row.reversesId=a.Reverses_Allocation__c==null?null:String.valueOf(a.Reverses_Allocation__c);
                row.currencyCode=a.FX_Native_Currency__c; row.direction=grouped.get(a.Cash_Event__c).event.direction;
                row.nativeAmount=a.Allocated_Native_Amount__c; row.bankNativeAmount=a.Bank_Native_Allocation__c;
                row.carryingUsd=a.Invoice_Carrying_USD__c; row.paymentUsd=a.Allocated_Cash_USD__c; row.settlementFxUsd=a.Settlement_FX_USD__c;
                grouped.get(a.Cash_Event__c).rows.add(row);
                if(related==invoiceId) { if(row.nativeAmount==null || row.carryingUsd==null) throw new ReadException('Incomplete invoice allocation.'); found.add(a.Id); nativeSum+=row.nativeAmount; carryingSum+=row.carryingUsd; }
            }
            if(found.size()!=invoiceRows.size() || nativeSum<0 || nativeSum>(Decimal)invoice.get('Document_Native_Amount__c') || carryingSum<0 || carryingSum>(Decimal)invoice.get(supplier?'Invoice_Amount__c':'Amount__c')) throw new ReadException('Invoice allocation totals require reconciliation.');
            return withInvoice(FcosTradePaidInvoiceReportV2.project(String.valueOf(invoiceId),ordered),invoice,supplier);
        }

        private FcosTradePaidInvoiceReportV2.Result staffPayments(Id invoiceId, List<Payment__c> invoiceRows,
            SObject invoice, Id party, Boolean supplier) {
            if (invoiceRows.size() > 200) throw new ReadException('Invoice cash history is too large.');
            String currencyCode = (String)invoice.get('FX_Native_Currency__c');
            String direction = supplier ? 'Buy' : 'Sell';
            Map<Id,Payment__c> bankRows = new Map<Id,Payment__c>();
            Set<Id> headers = new Set<Id>();
            Decimal nativeTotal = 0, carryingTotal = 0;
            for (Payment__c p : invoiceRows) {
                if (!validStaffAllocation(p,party,currencyCode,supplier) || (p.Remittance__c == null && p.Staff_Cash_Sequence__c != null))
                    throw new ReadException('Existing payment evidence requires reconciliation.');
                nativeTotal += p.Payment_Native_Amount__c;
                carryingTotal += p.Amount__c;
                if (p.Remittance__c == null) bankRows.put(p.Id,p);
                else headers.add(p.Remittance__c);
            }
            if (nativeTotal > (Decimal)invoice.get('Document_Native_Amount__c')
                || carryingTotal > (Decimal)invoice.get(supplier?'Invoice_Amount__c':'Amount__c'))
                throw new ReadException('Payment totals exceed the issued invoice carrying evidence.');
            Map<Id,List<Payment__c>> children = new Map<Id,List<Payment__c>>();
            if (!headers.isEmpty()) {
                for (Payment__c bank : (List<Payment__c>)Database.query(
                    'SELECT '+STAFF_FIELDS+' FROM Payment__c WHERE Id IN :headers ORDER BY Date__c,Id',AccessLevel.SYSTEM_MODE
                )) bankRows.put(bank.Id,bank);
                for (Id id : headers) {
                    if (!bankRows.containsKey(id)) throw new ReadException('The remittance is unavailable.');
                    children.put(id,new List<Payment__c>());
                }
                List<Payment__c> allocations = Database.query('SELECT '+STAFF_FIELDS+' FROM Payment__c WHERE Remittance__c IN :headers'
                    +' ORDER BY Staff_Cash_Sequence__c,Id LIMIT 201',AccessLevel.SYSTEM_MODE);
                if (allocations.size() > 200) throw new ReadException('Remittance cash history is too large.');
                for (Payment__c p : allocations) children.get(p.Remittance__c).add(p);
            }
            List<FcosTradePaidInvoiceReportV2.EventEvidence> evidence = new List<FcosTradePaidInvoiceReportV2.EventEvidence>();
            Set<Id> seen = new Set<Id>();
            // The selected invoice rows are already sorted. Each grouped bank movement appears only once.
            for (Payment__c p : invoiceRows) {
                Id bankId = p.Remittance__c == null ? p.Id : p.Remittance__c;
                if (seen.contains(bankId)) continue;
                seen.add(bankId);
                Payment__c bank = bankRows.get(bankId);
                String type = supplier ? 'Payable' : 'Receivable';
                if (!FcosStaffPaymentFxService.isStaffRecord(bank) || bank.Account__c != party || bank.Date__c == null
                    || bank.RecordType.DeveloperName != (headers.contains(bankId) ? type+'_Remittance' : type)
                    || bank.Remittance__c != null || bank.Cash_Event__c != null || bank.FX_Native_Currency__c != currencyCode
                    || bank.Payment_Native_Amount__c == null || bank.Payment_Native_Amount__c <= 0)
                    throw new ReadException('The staff cash movement requires reconciliation.');
                FcosTradePaidInvoiceReportV2.EventEvidence item = new FcosTradePaidInvoiceReportV2.EventEvidence();
                item.cashDate = bank.Date__c;
                item.event = new FcosTradeCashAllocationHistoryV2.EventScope();
                item.event.eventId = String.valueOf(bankId);
                item.event.direction = direction;
                item.event.currencyCode = currencyCode;
                item.event.nativeAmount = bank.Payment_Native_Amount__c;
                item.event.paymentUsd = verifiedStaffUsd(bank);
                item.event.completeHistory = true;
                item.event.serializedSequenceProven = true;
                item.rows = new List<FcosTradeCashAllocationHistoryV2.Row>();
                List<Payment__c> applications = headers.contains(bankId) ? children.get(bankId) : new List<Payment__c>{bank};
                for (Payment__c application : applications) {
                    if (!validStaffAllocation(application,party,currencyCode,supplier) || application.Date__c != bank.Date__c
                        || (application.Remittance__c != null && (application.Staff_Cash_Sequence__c == null
                            || application.Payment_Date_USD__c != null)))
                        throw new ReadException('Remittance allocation evidence requires reconciliation.');
                    Id linked = supplier ? application.Supplier_Invoice__c : application.Buyer_Invoice__c;
                    FcosTradeCashAllocationHistoryV2.Row row = new FcosTradeCashAllocationHistoryV2.Row();
                    row.id = String.valueOf(application.Id);
                    row.eventId = item.event.eventId;
                    row.sequence = application.Remittance__c == null ? 1 : application.Staff_Cash_Sequence__c.intValue();
                    row.kind = 'Applied';
                    row.invoiceId = String.valueOf(linked == null ? application.Id : linked);
                    row.currencyCode = currencyCode;
                    row.direction = direction;
                    row.nativeAmount = application.Payment_Native_Amount__c;
                    row.bankNativeAmount = row.nativeAmount;
                    row.carryingUsd = application.Amount__c;
                    item.rows.add(row);
                }
                evidence.add(item);
            }
            return FcosTradePaidInvoiceReportV2.project(String.valueOf(invoiceId),evidence);
        }

        private Boolean validStaffAllocation(Payment__c p, Id party, String currencyCode, Boolean supplier) {
            return FcosStaffPaymentFxService.isStaffRecord(p) && p.Cash_Event__c == null && p.Account__c == party
                && p.RecordType.DeveloperName == (supplier?'Payable':'Receivable')
                && p.FX_Native_Currency__c == currencyCode && p.Payment_Native_Amount__c != null && p.Payment_Native_Amount__c > 0
                && p.Amount__c != null && p.Amount__c >= 0 && (supplier ? p.Buyer_Invoice__c == null : p.Supplier_Invoice__c == null);
        }

        private Decimal verifiedStaffUsd(Payment__c bank) {
            Boolean foreign = bank.FX_Native_Currency__c != 'USD';
            Boolean hasRate = bank.Payment_FX_Revision__c != null || bank.Payment_FX_Rate__c != null
                || bank.Payment_FX_Effective_From__c != null || bank.Payment_FX_Effective_To__c != null;
            if (hasRate != (foreign && bank.Payment_Date_USD__c != null))
                throw new ReadException('Payment valuation evidence is inconsistent.');
            FcosTradeValuation.ApprovedRate rate;
            if (hasRate) {
                rate = new FcosTradeValuation.ApprovedRate(FcosTradeValuation.pairForCurrency(bank.FX_Native_Currency__c),
                    bank.Payment_FX_Revision__c,bank.Payment_FX_Rate__c,bank.Payment_FX_Effective_From__c,bank.Payment_FX_Effective_To__c);
            }
            Decimal usd = FcosTradeValuation.cash(bank.FX_Native_Currency__c,bank.Payment_Native_Amount__c,bank.Date__c,rate).accountingUsd;
            if (usd != bank.Payment_Date_USD__c) throw new ReadException('Stored payment valuation does not match the approved range.');
            return usd;
        }
    }
}
