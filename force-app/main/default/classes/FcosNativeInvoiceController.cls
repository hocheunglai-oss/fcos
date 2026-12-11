/** Renders native invoice financials solely from immutable issued-document evidence. */
public with sharing class FcosNativeInvoiceController {
    public class NativeInvoiceException extends Exception {}
    public class DisplayLine {
        public String description {get;set;}
        public String quantity {get;set;}
        public String unitPrice {get;set;}
        public String amount {get;set;}
        public String pricingBasis {get;set;}
        public String proformaQuantity {get;set;}
        public String proformaUnitPrice {get;set;}
        public String proformaAmount {get;set;}
    }
    public Invoice__c invoice {get;private set;}
    public List<DisplayLine> lines {get;private set;}
    public String nativeTotal {get;private set;}
    public String accountingTotal {get;private set;}
    public String companyRate {get;private set;}
    public String currencyCode {get;private set;}
    public Boolean isHkd {get {return currencyCode=='HKD';}}
    public Boolean isForeign {get {return currencyCode=='HKD' || currencyCode=='EUR';}}
    public String rateLabel {get {return currencyCode=='EUR' ? 'USD per EUR' : 'HKD per USD';}}
    public Boolean isProforma {get;private set;}
    public String documentDateLabel {get {return isProforma ? 'Proforma date' : 'Invoice date';}}
    public String depositRequested {get;private set;}
    public String depositUsdEquivalent {get;private set;}
    public String depositDisclosure {get;private set;}
    public Boolean showDeposit {get;private set;}
    public Date depositDueDate {get;private set;}
    public Map<String,String> presentation {get;private set;}
    public String title {get;private set;}
    public String proformaReference {get;private set;}
    public Boolean finalFromProforma {get;private set;}
    public static PageReference pdfPage(Id invoiceId, Boolean proforma) {
        PageReference page = proforma == true ? Page.FcosBuyerProforma : Page.FcosNativeInvoice;
        page.getParameters().put('id', String.valueOf(invoiceId));
        return page;
    }

    public String getProformaInvoiceDate() { return proformaDate(invoice.Invoice_Date__c); }
    public String getProformaDueDate() { return proformaDate(invoice.Invoice_Due_Date__c); }
    public String getProformaDepositDate() { return proformaDate(depositDueDate); }
    public String getProformaDepositRequested() { return groupedNumber(depositRequested, 2); }
    public String getProformaDepositUsdEquivalent() { return groupedNumber(depositUsdEquivalent, 2); }
    public String getProformaTotal() { return groupedNumber(nativeTotal, 2); }
    public String getProformaAccountingTotal() { return groupedNumber(accountingTotal, 2); }
    public String getProformaCompanyRate() { return groupedNumber(companyRate, 6); }

    public String getProformaPaymentTerm() {
        String description = presentation.get('proformaPaymentTerm');
        return String.isBlank(description) ? presentation.get('paymentTerm') : description;
    }

    public String getProformaInvoiceReference() {
        String reference = presentation.get('proformaInvoiceReference');
        if (String.isNotBlank(reference)) return reference;
        reference = presentation.get('reference');
        return String.isBlank(reference) ? invoice.Name : reference.substringBefore(' / P/O VOYAGE # ');
    }

    public String getProformaPo() {
        String po = presentation.get('proformaPo');
        if (String.isNotBlank(po)) return po;
        String reference = presentation.get('reference');
        return reference != null && reference.contains(' / P/O VOYAGE # ')
            ? reference.substringAfter(' / P/O VOYAGE # ') : '';
    }

    public Boolean getProformaHasPo() { return String.isNotBlank(getProformaPo()); }

    public Boolean getProformaHasIntermediaryBank() {
        return String.isNotBlank(presentation.get('intermediaryBank'));
    }

    public Boolean getProformaShowStamp() {
        String stamp = presentation.get('proformaStamp');
        return stamp == 'round' || stamp == 'signed' ||
            (String.isBlank(stamp) && presentation.get('legalEntity') == 'FRATELLI COSULICH BUNKERS (HK) LTD');
    }

    public Boolean getProformaSignedStamp() { return presentation.get('proformaStamp') == 'signed'; }

    private String proformaVesselName() {
        String vessel = presentation.get('vessel');
        if (String.isBlank(vessel)) return '';
        String imo = presentation.get('imo');
        return vessel.toUpperCase() + (String.isBlank(imo) ? '' : ' (IMO: ' + imo + ')');
    }

    public String getProformaVesselHeading() {
        String vessel = proformaVesselName();
        return String.isBlank(vessel) ? '' : 'M/V ' + vessel + ' & OWNERS, CHARTERERS, MANAGERS &';
    }

    public String getProformaSupplyText() {
        String vessel = proformaVesselName();
        String port = presentation.get('port');
        if (String.isBlank(vessel)) return '';
        Boolean supplied = presentation.containsKey('proformaSupplied')
            ? presentation.get('proformaSupplied') == 'true' : invoice.Delivery_Date__c != null;
        String scheduled = presentation.get('proformaExpectedRange');
        String dates = supplied ? proformaDate(invoice.Delivery_Date__c) : scheduled;
        return (supplied ? 'FOR BUNKERS SUPPLIED TO ' : 'TO BE SUPPLIED TO ') + vessel
            + (String.isBlank(port) ? '' : ' AT ' + port.toUpperCase())
            + (String.isBlank(dates) ? '' : ' ON ' + dates);
    }

    public FcosNativeInvoiceController() {
        Id invoiceId=(Id)ApexPages.currentPage().getParameters().get('id');
        if(invoiceId==null) throw new NativeInvoiceException('An exact saved native invoice is required.');
        Invoice__c stored=[SELECT Id,Name,Invoice_Date__c,Invoice_Due_Date__c,Delivery_Date__c,
            Amount__c,Legacy_USD_Charge_Proof__c,Original_Invoice__c,FX_Valuation_Basis__c,FX_Native_Currency__c,FX_Valuation_Date__c,Document_Native_Amount__c,Reissue_Of_Invoice__c,Document_FX_Fingerprint__c,Document_Presentation_JSON__c,Document_Currency__c,Document_HKD_Amount__c,Document_FX_Rate__c,
            Document_FX_Revision__c,Document_FX_Confirmed_At__c,Document_FX_Side__c,Proforma__c,Deprecated__c,Final_Of_Proforma__c,Final_Of_Proforma__r.Name,
            Deposit_Requested_HKD__c,Deposit_Requested_USD__c,Deposit_Due_Date__c
            FROM Invoice__c WHERE Id=:invoiceId];
        applyDocument(stored,FcosTradeDocumentLineService.readForAuthorizedDocument(invoiceId));
    }

    @TestVisible private FcosNativeInvoiceController(Invoice__c stored,List<Trade_Document_Line__c> evidence) {
        applyDocument(stored,evidence);
    }

    private void applyDocument(Invoice__c stored,List<Trade_Document_Line__c> evidence) {
        invoice=stored;
        lines=project(invoice,evidence);
        presentation=readPresentation(invoice.Document_Presentation_JSON__c);
        currencyCode=invoice.FX_Valuation_Basis__c=='invoice-date-v2' ? invoice.FX_Native_Currency__c : invoice.Document_Currency__c;
        nativeTotal=decimalText(invoice.FX_Valuation_Basis__c=='invoice-date-v2' ? invoice.Document_Native_Amount__c : (isHkd?invoice.Document_HKD_Amount__c:invoice.Amount__c),2);
        accountingTotal=decimalText(invoice.Amount__c,2);
        companyRate=decimalText(invoice.Document_FX_Rate__c,6);
        isProforma=invoice.Proforma__c==true;depositDueDate=invoice.Deposit_Due_Date__c;
        Decimal deposit=isHkd?invoice.Deposit_Requested_HKD__c:invoice.Deposit_Requested_USD__c;
        Decimal depositUsd=invoice.Deposit_Requested_USD__c;
        if (isProforma && invoice.FX_Valuation_Basis__c=='invoice-date-v2' && depositDueDate!=null) {
            deposit=Decimal.valueOf(presentation.get('depositNative'));
            if (deposit<=0 || deposit>invoice.Document_Native_Amount__c) {
                throw new NativeInvoiceException('The saved proforma deposit does not match the immutable document total.');
            }
            depositUsd=currencyCode=='EUR' ? deposit*invoice.Document_FX_Rate__c
                : isHkd ? deposit/invoice.Document_FX_Rate__c : deposit;
        }
        showDeposit=depositDueDate!=null;depositRequested=decimalText(deposit,2);depositUsdEquivalent=decimalText(depositUsd,2);
        depositDisclosure=isProforma?'This proforma is a payment request. It is not evidence that cash was received or allocated.':'The gross invoice amount is shown above. Any actual deposit allocation is recorded separately.';
        finalFromProforma=invoice.Final_Of_Proforma__c!=null;proformaReference=finalFromProforma?invoice.Final_Of_Proforma__r.Name:null;
        title=isProforma?'PROFORMA INVOICE':invoice.Amount__c<0?'CREDIT NOTE':'INVOICE';
    }
    public static String capturePresentation(Id stemId) {
        return capturePresentation(stemId,false);
    }
    public static String capturePresentation(Id stemId,Boolean allowReviewedDepositTerms) {
        return capturePresentation(stemId,allowReviewedDepositTerms,false);
    }

    public static String capturePresentation(Id stemId,Boolean allowReviewedDepositTerms,Boolean buyerProforma) {
        STEM__c stem=[SELECT Id,KeyStem__c,Partial_CIA__c,Account__r.Name,Account__r.Imported_Address__c,
            Account__r.Banking_Preference__c,Account__r.Attn_Override__c,Account__r.Attn__c,
            Account__r.Chop_Type_Buyer_Invoice__c,Delivery_Date__c,Expected_Delivery_Date__c,ETA_ETB__c,
            ETA_Start_Date__c,ETA_End_Date__c,ETB_Start_Date__c,ETB_End_Date__c,
            ETCD_Start_Date__c,ETCD_End_Date__c,ETD_Start_Date__c,ETD_End_Date__c,
            Contact__r.Salutation,Contact__r.Name,Vessel__r.Name,Vessel__r.IMO__c,Port__r.Name,Payment_Term__c,Mailing_Requirement__c,PO_Voyage_Number__c,
            Buyer_Broker__c,Buyer_Broker__r.Name,Buyer_Broker__r.Invoice_Format__c,Buyer_Broker__r.Imported_Address__c,
            Buyer_Broker__r.Attn_Override__c,Buyer_Broker__r.Attn__c,Buyer_Broker__r.Default_Contact__c,
            Buyer_Broker__r.Default_Contact__r.Salutation,Buyer_Broker__r.Default_Contact__r.Name
            FROM STEM__c WHERE Id=:stemId];
        if(stem.Partial_CIA__c==true && !allowReviewedDepositTerms) throw new NativeInvoiceException('Reconcile native prepayments before generating the invoice.');
        String bank=stem.Account__r.Banking_Preference__c;
        if(bank!='DBS' && bank!='UBS') throw new NativeInvoiceException('Set the buyer banking preference explicitly to DBS or UBS.');
        SObject configuration=bank=='DBS'?(SObject)DBS_Bank__c.getOrgDefaults():(SObject)UBS_Bank__c.getOrgDefaults();
        if(configuration==null || String.isBlank((String)configuration.get('Beneficiary_Bank__c'))
            || String.isBlank((String)configuration.get('Beneficiary__c')) || String.isBlank((String)configuration.get('Account_No__c')))
            throw new NativeInvoiceException('The selected beneficiary bank instructions are incomplete.');
        List<Payment_Term__c> terms=[SELECT Name,Description__c FROM Payment_Term__c WHERE Name=:stem.Payment_Term__c LIMIT 1];
        if(terms.isEmpty()) throw new NativeInvoiceException('A configured invoice payment term is required.');
        Map<String,String> header=new Map<String,String>{
            'version'=>'1','legalEntity'=>'FRATELLI COSULICH BUNKERS (HK) LTD',
            'companyContact'=>'UNITS 02-03, 23/F, PLAZA 228, 228 WAN CHAI ROAD, HONG KONG; T +852-25299138 GENERAL@COSULICH.COM.HK',
            'buyerName'=>stem.Account__r.Name,'buyerAddress'=>stem.Account__r.Imported_Address__c,
            'attention'=>stem.Account__r.Attn_Override__c==true?stem.Account__r.Attn__c:stem.Contact__r==null?'':(stem.Contact__r.Salutation==null?'':stem.Contact__r.Salutation+' ')+stem.Contact__r.Name,
            'vessel'=>stem.Vessel__r==null?'':stem.Vessel__r.Name,'imo'=>stem.Vessel__r==null?'':stem.Vessel__r.IMO__c,
            'port'=>stem.Port__r==null?'':stem.Port__r.Name,'reference'=>stem.KeyStem__c,
            'paymentTerm'=>terms[0].Name+' '+(terms[0].Description__c==null?'':terms[0].Description__c),
            'bankSelection'=>bank,'beneficiaryBank'=>(String)configuration.get('Beneficiary_Bank__c'),
            'beneficiary'=>(String)configuration.get('Beneficiary__c'),'accountNumber'=>(String)configuration.get('Account_No__c'),
            'intermediaryBank'=>bank=='UBS'?(String)configuration.get('Intermediary_Bank__c'):'',
            'paymentInstruction'=>'PLEASE MAKE PAYMENT BY TELEGRAPHIC TRANSFER, FREE OF ANY BANK CHARGES. PLEASE MENTION OUR INVOICE REFERENCE NUMBER WHEN SENDING PAYMENT.'
        };
        if(stem.Buyer_Broker__c!=null && stem.Buyer_Broker__r.Invoice_Format__c=='Buyer C/O Broker') {
            header.put('buyerName',stem.Account__r.Name+' — C/O '+stem.Buyer_Broker__r.Name);
            header.put('buyerAddress',stem.Buyer_Broker__r.Imported_Address__c);
            header.put('attention',stem.Buyer_Broker__r.Attn_Override__c==true?stem.Buyer_Broker__r.Attn__c:
                stem.Buyer_Broker__r.Default_Contact__c==null?'':
                (stem.Buyer_Broker__r.Default_Contact__r.Salutation==null?'':stem.Buyer_Broker__r.Default_Contact__r.Salutation+' ')+stem.Buyer_Broker__r.Default_Contact__r.Name);
        }
        header.put('mailingRequirement',stem.Mailing_Requirement__c);
        if(stem.Mailing_Requirement__c!=null && stem.Mailing_Requirement__c.contains('-2'))
            header.put('reference',stem.KeyStem__c+' / P/O VOYAGE # '+(stem.PO_Voyage_Number__c==null?'':stem.PO_Voyage_Number__c));
        if(stem.Mailing_Requirement__c!=null && stem.Mailing_Requirement__c.contains('-4'))
            throw new NativeInvoiceException('The buyer requires BDN product names. Verify and snapshot those names before generating a native invoice.');
        // Existing buyer-confirmation seller rule: a Singapore trustee changes the legal seller.
        List<STEM_Extra_Cost__c> trustee=[SELECT Id FROM STEM_Extra_Cost__c WHERE STEM__c=:stemId
            AND Product2Id__r.Name='TRUSTEE SERVICE' AND Supplier__r.Name='FRATELLI COSULICH BUNKERS (S) PTE LTD' LIMIT 1];
        if(!trustee.isEmpty()) {
            header.put('legalEntity','FRATELLI COSULICH BUNKERS (S) PTE LTD.');
            if(!((String)configuration.get('Beneficiary__c')).toUpperCase().contains('FRATELLI COSULICH BUNKERS (S)'))
                throw new NativeInvoiceException('The Singapore trustee seller requires matching configured beneficiary instructions before native invoicing.');
        }
        if (buyerProforma) {
            header.put('proformaInvoiceReference', stem.KeyStem__c);
            if (stem.Mailing_Requirement__c != null && stem.Mailing_Requirement__c.contains('-2')) {
                header.put('proformaPo', stem.PO_Voyage_Number__c);
            }
            header.put('proformaPaymentTerm', terms[0].Description__c);
            header.put('proformaSupplied', String.valueOf(stem.Delivery_Date__c != null));
            header.put('proformaExpectedRange', expectedRange(stem));
            String stamp = !trustee.isEmpty() ? 'none'
                : stem.Account__r.Chop_Type_Buyer_Invoice__c == 'With Singature' ? 'signed' : 'round';
            header.put('proformaStamp', stamp);
        }
        String snapshot=JSON.serialize(header);
        if(snapshot.length()>32768) throw new NativeInvoiceException('Invoice presentation exceeds the supported snapshot size.');
        return snapshot;
    }
    @TestVisible private static String expectedRange(STEM__c stem) {
        Date first;
        Date last;
        for (Date entry : new List<Date>{stem.ETA_Start_Date__c,stem.ETA_End_Date__c,
            stem.ETB_Start_Date__c,stem.ETB_End_Date__c,stem.ETCD_Start_Date__c,stem.ETCD_End_Date__c,
            stem.ETD_Start_Date__c,stem.ETD_End_Date__c}) {
            if (entry == null) continue;
            if (first == null || entry < first) first = entry;
            if (last == null || entry > last) last = entry;
        }
        if (first == null || (stem.ETA_ETB__c == 'PROMPT' && stem.Expected_Delivery_Date__c != null)) {
            first = stem.Expected_Delivery_Date__c;
        }
        if (first == null) return '';
        return proformaDate(first) + (last != null && last > first ? '-' + proformaDate(last) : '');
    }

    private static String proformaDate(Date value) {
        if (value == null) return '';
        return Datetime.newInstanceGmt(value.year(),value.month(),value.day(),0,0,0).formatGmt('dd/MM/yyyy');
    }

    private static String groupedNumber(String value, Integer minimumDecimals) {
        if (String.isBlank(value)) return '';
        Boolean negative = value.startsWith('-');
        String unsigned = negative ? value.substring(1) : value;
        String digits = unsigned.substringBefore('.');
        String fraction = unsigned.contains('.') ? unsigned.substringAfter('.') : '';
        while (fraction.length() > minimumDecimals && fraction.endsWith('0')) {
            fraction = fraction.substring(0,fraction.length()-1);
        }
        String integral = '';
        for (Integer i = 0; i < digits.length(); i++) {
            if (i > 0 && Math.mod(digits.length()-i,3) == 0) integral += ',';
            integral += digits.substring(i,i+1);
        }
        return (negative ? '-' : '') + integral + (String.isBlank(fraction) ? '' : '.' + fraction);
    }

    @TestVisible private static Map<String,String> readPresentation(String snapshot) {
        if(String.isBlank(snapshot)) throw new NativeInvoiceException('The immutable invoice presentation snapshot is missing.');
        Map<String,String> result=(Map<String,String>)JSON.deserialize(snapshot,Map<String,String>.class);
        if(result==null || result.get('version')!='1' || String.isBlank(result.get('legalEntity')) || String.isBlank(result.get('buyerName'))
            || String.isBlank(result.get('beneficiaryBank')) || String.isBlank(result.get('accountNumber')))
            throw new NativeInvoiceException('The immutable invoice presentation snapshot is incomplete.');
        // Visualforce map bindings reject absent or null keys. Render optional
        // details as blank without rewriting the saved invoice snapshot.
        for (String field : new List<String>{'buyerAddress','attention','vessel','imo','port','customerPo','intermediaryBank'}) {
            if (result.get(field) == null) result.put(field, '');
        }
        return result;
    }
    @TestVisible private static String decimalText(Decimal value,Integer scale) {
        return value==null?'':String.valueOf(value.setScale(scale,RoundingMode.HALF_UP));
    }
    /** This is an invoice-only proof; it does not create a trade-side or V2 payment identity. */
    public static Boolean isLegacyUsdChargeProof(Invoice__c row) {
        if (row == null) return false;
        Map<String,Object> fields = row.getPopulatedFieldsAsMap();
        String proof = (String)fields.get('Legacy_USD_Charge_Proof__c');
        return !String.isBlank(proof) && Pattern.matches('[a-f0-9]{64}', proof)
            && proof == (String)fields.get('Document_FX_Fingerprint__c')
            && fields.get('Document_Currency__c') == 'USD' && fields.get('Amount__c') != null
            && (Decimal)fields.get('Amount__c') > 0 && fields.get('Invoice_Date__c') != null
            && fields.get('Document_FX_Confirmed_At__c') != null && fields.get('Document_FX_Side__c') == null
            && fields.get('Document_HKD_Amount__c') == null && fields.get('Document_FX_Rate__c') == null
            && fields.get('Document_FX_Revision__c') == null && fields.get('FX_Valuation_Basis__c') == null
            && fields.get('FX_Native_Currency__c') == null && fields.get('FX_Valuation_Date__c') == null
            && fields.get('Document_Native_Amount__c') == null && fields.get('Proforma__c') != true
            && fields.get('Deprecated__c') != true && fields.get('Original_Invoice__c') == null
            && fields.get('Reissue_Of_Invoice__c') == null;
    }
    @TestVisible private static List<DisplayLine> project(Invoice__c document,List<Trade_Document_Line__c> evidence) {
        Boolean legacy = isLegacyUsdChargeProof(document);
        if (document.getPopulatedFieldsAsMap().get('Legacy_USD_Charge_Proof__c') != null && !legacy)
            throw new NativeInvoiceException('The invoice-bound USD charge proof is invalid.');
        Boolean v2=document.FX_Valuation_Basis__c=='invoice-date-v2';
        Boolean versionedLines = v2 || legacy;
        Boolean hkd=document.Document_Currency__c=='HKD';
        String nativeCurrency=v2?document.FX_Native_Currency__c:document.Document_Currency__c;
        Boolean v2Foreign=v2 && (nativeCurrency=='HKD' || nativeCurrency=='EUR');
        Boolean v2Usd=v2 && nativeCurrency=='USD';
        Boolean ordinaryUsdProforma=v2Usd && document.Proforma__c==true && document.Document_FX_Side__c==null;
        Boolean managedUsd=!v2 && document.Document_Currency__c=='USD' && document.Document_FX_Side__c!=null
            && document.Document_FX_Confirmed_At__c!=null && !String.isBlank(document.Document_FX_Fingerprint__c);
        if((!v2 && !hkd && !managedUsd && !legacy) || (v2 && !v2Foreign && !v2Usd) || document.Amount__c==null
            || (v2 && (document.Document_Currency__c!='USD' || document.Document_Native_Amount__c==null || document.FX_Valuation_Date__c!=document.Invoice_Date__c || String.isBlank(document.Document_FX_Fingerprint__c) || (document.Document_FX_Side__c==null && !ordinaryUsdProforma)))
            || (v2Foreign && (document.Document_FX_Rate__c==null || document.Document_FX_Rate__c<=0 || String.isBlank(document.Document_FX_Revision__c)))
            || (v2Usd && (document.Document_FX_Rate__c!=null || document.Document_FX_Revision__c!=null))
            || (hkd && (document.Document_HKD_Amount__c==null || document.Document_FX_Rate__c==null || document.Document_FX_Rate__c<=0 || String.isBlank(document.Document_FX_Revision__c)))
            || (managedUsd && (document.Document_HKD_Amount__c!=null || document.Document_FX_Rate__c!=null || document.Document_FX_Revision__c!=null || String.isBlank(document.Document_FX_Fingerprint__c)))
            || document.Document_FX_Confirmed_At__c==null || document.Deprecated__c==true || evidence.isEmpty())
            throw new NativeInvoiceException('A confirmed active native invoice and immutable line evidence are required.');
        Decimal total=0;Decimal usdTotal=0;Boolean hasConvertedCharge=false;List<DisplayLine> output=new List<DisplayLine>();
        for(Trade_Document_Line__c line:evidence) {
            if(line.Currency__c!=document.Document_Currency__c || (versionedLines && (line.FX_Valuation_Basis__c!='invoice-date-v2' || line.FX_Native_Currency__c!=nativeCurrency || line.FX_Valuation_Date__c!=(legacy ? document.Invoice_Date__c : document.FX_Valuation_Date__c))) || line.FX_Rate__c!=document.Document_FX_Rate__c || line.FX_Revision__c!=document.Document_FX_Revision__c || line.Native_Amount__c==null || (managedUsd && line.Native_Amount__c!=line.Accounting_USD__c))
                throw new NativeInvoiceException('The document line currency or original rate does not match the invoice.');
            if (line.Pricing_Mode__c == 'ConvertedCharge') hasConvertedCharge=true;
            DisplayLine display=new DisplayLine();display.description=line.Description__c;
            if(line.Pricing_Mode__c=='Minimum') {
                if(line.Native_Minimum__c==null) throw new NativeInvoiceException('The immutable minimum charge is missing.');
                display.pricingBasis='Minimum charge '+nativeCurrency+' '+decimalText(line.Native_Minimum__c,8)+' applies';
            } else if(line.Pricing_Mode__c=='Lumpsum') {
                if(line.Native_Lumpsum__c==null) throw new NativeInvoiceException('The immutable lumpsum charge is missing.');
                display.pricingBasis='Fixed lumpsum '+nativeCurrency+' '+decimalText(line.Native_Lumpsum__c,8);
            } else if(line.Pricing_Mode__c=='Excluded') {
                if(line.Native_Amount__c!=0) throw new NativeInvoiceException('An excluded charge must have zero amount.');
                display.pricingBasis='Excluded from this trading side';
            } else if (line.Pricing_Mode__c == 'ConvertedCharge' && versionedLines) {
                display.pricingBasis='Converted charge at the approved invoice-date rate';
            } else if ((legacy || ordinaryUsdProforma) && line.Pricing_Mode__c == 'ExistingUSD') {
                display.pricingBasis='Recorded USD amount';
            } else if(line.Pricing_Mode__c=='Unit') display.pricingBasis='Quantity × agreed unit price';
            else throw new NativeInvoiceException('The immutable pricing basis is missing or unsupported.');
            if(versionedLines && line.Accounting_USD__c==null) throw new NativeInvoiceException('The immutable USD line amount is missing.');
            if(versionedLines) usdTotal+=line.Accounting_USD__c;
            Decimal exactAmount=FcosTradeDocumentLineService.nativeAmount(line);
            total+=exactAmount;
            display.quantity=decimalText(line.Quantity__c,6)+' '+(line.Unit__c==null?'':line.Unit__c);
            display.unitPrice=line.Pricing_Mode__c == 'ConvertedCharge' ? '' : decimalText(line.Native_Unit_Price__c,8);
            display.amount=decimalText(legacy ? line.Accounting_USD__c : exactAmount,2);
            if (document.Proforma__c == true) {
                String quantity = groupedNumber(decimalText(line.Quantity__c,6),3);
                display.proformaQuantity = String.isBlank(quantity) || String.isBlank(line.Unit__c)
                    ? quantity : quantity + ' ' + line.Unit__c;
                display.proformaUnitPrice = groupedNumber(display.unitPrice,2);
                display.proformaAmount = groupedNumber(display.amount,2);
            }
            output.add(display);
        }
        if (legacy && !hasConvertedCharge) throw new NativeInvoiceException('The invoice-bound charge evidence is missing.');
        Decimal expectedNative=v2?document.Document_Native_Amount__c:(hkd?document.Document_HKD_Amount__c:document.Amount__c);
        if(total.setScale(2,RoundingMode.HALF_UP)!=expectedNative || (versionedLines && usdTotal.setScale(2,RoundingMode.HALF_UP)!=document.Amount__c) || (hkd && (expectedNative/document.Document_FX_Rate__c).setScale(2,RoundingMode.HALF_UP)!=document.Amount__c))
            throw new NativeInvoiceException('Immutable document lines do not reconcile to the saved native and USD totals.');
        return output;
    }
}
