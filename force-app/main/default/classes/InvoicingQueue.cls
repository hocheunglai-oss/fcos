public with sharing class InvoicingQueue {
    private static final Integer PAGE_SIZE = 200;
    private static final Date DELIVERY_FLOOR = Date.newInstance(2026, 1, 1);
    public static String page(Id afterId) {
        return fetch(afterId, null);
    }
    public static Boolean canChase(Id stemId, Id supplierId) {
        if (stemId == null || supplierId == null) return false;
        Map<String, Object> result = (Map<String, Object>) JSON.deserializeUntyped(fetch(null, stemId));
        for (Object item : (List<Object>) result.get('rows')) {
            Map<String, Object> row = (Map<String, Object>) item;
            for (Object entry : (List<Object>) row.get('suppliers')) {
                Map<String, Object> supplier = (Map<String, Object>) entry;
                if (String.valueOf(supplier.get('id')) == String.valueOf(supplierId)
                    && supplier.get('bdn') == true) return true;
            }
        }
        return false;
    }
    private static String fetch(Id afterId, Id onlyId) {
        Date cutoff = DELIVERY_FLOOR;
        String query = 'SELECT Id, Name, Account__r.Name, Vessel__r.Name, Port__r.Name, '
            + 'Expected_Delivery_Date__c, Delivery_Date__c, Invoice_Date__c, Invoice_Due_Date__c, '
            + 'Payment_Term__c, Invoice_Status__c FROM STEM__c WHERE RecordType.Name = \'Originated\' '
            + 'AND (Delivery_Date__c >= :cutoff OR (Delivery_Date__c = null AND '
            + '(Expected_Delivery_Date__c >= :cutoff OR Expected_Delivery_Date__c = null))) ';
        if (afterId != null) query += 'AND Id > :afterId ';
        if (onlyId != null) query += 'AND Id = :onlyId ';
        query += 'ORDER BY Id LIMIT :PAGE_SIZE';
        List<STEM__c> stems = Database.query(query);
        Set<Id> ids = new Map<Id, STEM__c>(stems).keySet();
        Map<Id, List<STEM_Line_Item__c>> lines = new Map<Id, List<STEM_Line_Item__c>>();
        Map<Id, List<STEM_Extra_Cost__c>> extras = new Map<Id, List<STEM_Extra_Cost__c>>();
        for (STEM_Line_Item__c line : [SELECT STEM__c, Original_Supplier__c, Original_Supplier__r.Name,
                Product__r.Name, Product__r.Family, Unit_Buy_At__c, Total_Cost__c, Total_Price__c,
                Supplier_Invoice__c, Supplier_Invoice__r.Proforma__c, Buyer_Invoice__c,
                Buyer_Invoice__r.Proforma__c, Buyer_Invoice__r.Deprecated__c
                FROM STEM_Line_Item__c WHERE STEM__c IN :ids AND Cancelled__c = false]) {
            if (!lines.containsKey(line.STEM__c)) lines.put(line.STEM__c, new List<STEM_Line_Item__c>());
            lines.get(line.STEM__c).add(line);
        }
        for (STEM_Extra_Cost__c extra : [SELECT STEM__c, Supplier__c, Supplier__r.Name,
                Product2Id__r.Name, Description__c, Line_Total_Buy__c, Line_Total__c,
                Supplier_Invoice__c, Supplier_Invoice__r.Proforma__c, Buyer_Invoice__c,
                Buyer_Invoice__r.Proforma__c, Buyer_Invoice__r.Deprecated__c
                FROM STEM_Extra_Cost__c WHERE STEM__c IN :ids AND Cancelled__c = false]) {
            if (!extras.containsKey(extra.STEM__c)) extras.put(extra.STEM__c, new List<STEM_Extra_Cost__c>());
            extras.get(extra.STEM__c).add(extra);
        }
        Set<Id> stemsWithCancelledLines = new Set<Id>();
        for (AggregateResult result : [SELECT STEM__c stemId FROM STEM_Line_Item__c
                WHERE STEM__c IN :ids AND Cancelled__c = true GROUP BY STEM__c]) {
            stemsWithCancelledLines.add((Id) result.get('stemId'));
        }
        List<Object> rows = new List<Object>();
        for (STEM__c stem : stems) {
            Boolean allLinesCancelled = stemsWithCancelledLines.contains(stem.Id)
                && !lines.containsKey(stem.Id);
            Map<String, Object> row = buildRow(stem, lines.get(stem.Id), extras.get(stem.Id), Date.today(), allLinesCancelled);
            if (row != null) rows.add(row);
        }
        return JSON.serialize(new Map<String, Object>{'rows' => rows,
            'nextId' => stems.size() == PAGE_SIZE ? stems[stems.size() - 1].Id : null,
            'recentFrom' => recentFrom(System.now())});
    }
    @TestVisible private static String recentFrom(Datetime instant) {
        Date hongKongToday = Date.valueOf(instant.format('yyyy-MM-dd', 'Asia/Hong_Kong'));
        return String.valueOf(hongKongToday.addDays(-14));
    }
    @TestVisible private static Map<String, Object> build(STEM__c stem, List<STEM_Line_Item__c> lines,
            List<STEM_Extra_Cost__c> extras, Date today) {
        return buildRow(stem, lines, extras, today, false);
    }
    private static Map<String, Object> buildRow(STEM__c stem, List<STEM_Line_Item__c> lines,
            List<STEM_Extra_Cost__c> extras, Date today, Boolean allLinesCancelled) {
        Date delivery = stem.Delivery_Date__c == null ? stem.Expected_Delivery_Date__c : stem.Delivery_Date__c;
        if (delivery != null && delivery < DELIVERY_FLOOR) return null;
        if (!allLinesCancelled && stem.Invoice_Status__c != 'Cancelled' && stem.Delivery_Date__c != null && stem.Delivery_Date__c > today) return null;
        if (lines == null) lines = new List<STEM_Line_Item__c>();
        if (extras == null) extras = new List<STEM_Extra_Cost__c>();
        Boolean cancelled = stem.Invoice_Status__c == 'Cancelled' || allLinesCancelled;
        Date expected = stem.Expected_Delivery_Date__c, actual = stem.Delivery_Date__c;
        Date due = stem.Invoice_Due_Date__c;
        Boolean estimated = false;
        if (due == null && expected != null && String.isNotBlank(stem.Payment_Term__c)) {
            Matcher term = Pattern.compile('^\\s*(\\d+)').matcher(stem.Payment_Term__c);
            if (term.find()) { due = expected.addDays(Integer.valueOf(term.group(1)) - 1); estimated = true; }
        }
        Boolean nearDue = due != null && due <= today.addDays(1);
        Boolean bdn = !cancelled && actual == null && expected != null &&
            (today > expected || (today >= expected && nearDue));
        Set<String> productNames = new Set<String>();
        Boolean buyerPending = false;
        Boolean buyerProforma = false;
        Map<String, Map<String, Object>> suppliers = new Map<String, Map<String, Object>>();
        for (STEM_Line_Item__c line : lines) {
            if (line.Product__r != null && String.isNotBlank(line.Product__r.Name)) productNames.add(line.Product__r.Name.trim());
            if (!cancelled && !finalBuyer(line.Buyer_Invoice__c, line.Buyer_Invoice__r)) {
                buyerPending = true;
                if (line.Buyer_Invoice__r != null && line.Buyer_Invoice__r.Proforma__c == true) buyerProforma = true;
            }
            Boolean payable = nonzero(line.Unit_Buy_At__c) || nonzero(line.Total_Cost__c);
            Boolean fuel = line.Product__r != null && new Set<String>{'MGO','VLSFO','MDO','HSFO','LSMDO','ULSFO','LSMGO'}.contains(line.Product__r.Family);
            if ((payable || (fuel && bdn)) && !cancelled) addSupplier(suppliers, line.Original_Supplier__c,
                line.Original_Supplier__r == null ? null : line.Original_Supplier__r.Name,
                line.Product__r == null ? 'Product' : line.Product__r.Name,
                fuel, bdn, payable,
                line.Supplier_Invoice__c, line.Supplier_Invoice__r);
        }
        for (STEM_Extra_Cost__c extra : extras) {
            String chargeLabel = extra.Product2Id__r == null ? extra.Description__c : extra.Product2Id__r.Name;
            if (String.isNotBlank(chargeLabel)) productNames.add(chargeLabel.trim());
            if (nonzero(extra.Line_Total__c) && !finalBuyer(extra.Buyer_Invoice__c, extra.Buyer_Invoice__r)) buyerPending = true;
            if (nonzero(extra.Line_Total__c) && extra.Buyer_Invoice__r != null && extra.Buyer_Invoice__r.Proforma__c == true) buyerProforma = true;
            if (nonzero(extra.Line_Total_Buy__c)) addSupplier(suppliers, extra.Supplier__c,
                extra.Supplier__r == null ? null : extra.Supplier__r.Name,
                extra.Product2Id__r == null ? (String.isBlank(extra.Description__c) ? 'Extra charge' : extra.Description__c) : extra.Product2Id__r.Name,
                false, false, true, extra.Supplier_Invoice__c, extra.Supplier_Invoice__r);
        }
        Boolean buyerActionable = buyerPending && (cancelled || actual != null || bdn && nearDue);
        Boolean supplierPending = false, supplierProforma = false;
        List<Object> supplierRows = new List<Object>();
        for (Map<String, Object> supplier : suppliers.values()) {
            if (!((List<String>)supplier.get('pending')).isEmpty()) supplierPending = true;
            if (supplier.get('proforma') == true) supplierProforma = true;
            supplierRows.add(supplier);
        }
        Boolean supplierActionable = supplierPending && (cancelled || actual != null);
        if (!buyerActionable && !supplierActionable && !bdn) return null;
        List<String> products = new List<String>(productNames);
        products.sort();
        Integer age = actual == null ? (expected == null ? null : expected.daysBetween(today)) : actual.daysBetween(today);
        return new Map<String, Object>{'id'=>stem.Id, 'name'=>stem.Name,
            'vessel'=>stem.Vessel__r == null ? null : stem.Vessel__r.Name,
            'port'=>stem.Port__r == null ? null : stem.Port__r.Name,
            'buyer'=>stem.Account__r == null ? null : stem.Account__r.Name,
            'expected'=>expected, 'actual'=>actual, 'recordedDue'=>stem.Invoice_Due_Date__c,
            'due'=>due, 'estimated'=>estimated, 'products'=>products,
            'term'=>stem.Payment_Term__c, 'age'=>age, 'cancelled'=>cancelled,
            'buyerAction'=>buyerActionable ? (actual == null && !cancelled ? 'Issue buyer invoice · Awaiting BDN' : (buyerProforma ? 'Issue final buyer invoice' : 'Issue buyer invoice')) : null,
            'bdn'=>bdn, 'buyerUrgent'=>buyerActionable && (nearDue || (actual != null && actual.daysBetween(today) >= 4)),
            'bdnUrgent'=>bdn && (nearDue || expected.daysBetween(today) >= 7),
            'supplierAction'=>supplierActionable ? (supplierProforma ? 'Awaiting final supplier invoice' : 'Awaiting supplier invoice') : null, 'suppliers'=>supplierRows};
    }
    private static Boolean nonzero(Decimal n) { return n != null && n != 0; }
    private static Boolean finalBuyer(Id invoiceId, Invoice__c invoice) {
        return invoiceId != null && invoice != null && invoice.Proforma__c != true && invoice.Deprecated__c != true;
    }
    private static void addSupplier(Map<String, Map<String, Object>> suppliers, Id supplierId, String name,
            String label, Boolean fuel, Boolean bdn, Boolean payable, Id invoiceId, Supplier_Invoice__c invoice) {
        String key = supplierId == null ? 'unknown' : String.valueOf(supplierId);
        if (!suppliers.containsKey(key)) suppliers.put(key, new Map<String, Object>{'id'=>supplierId,
            'name'=>name == null ? 'Unknown supplier' : name, 'bdn'=>false,
            'pending'=>new List<String>(), 'covered'=>new List<String>()});
        Map<String, Object> supplier = suppliers.get(key);
        if (fuel && bdn) supplier.put('bdn', true);
        if (!payable) return;
        if (invoice != null && invoice.Proforma__c == true) supplier.put('proforma', true);
        Boolean finalInvoice = invoiceId != null && invoice != null && invoice.Proforma__c != true;
        ((List<String>)supplier.get(finalInvoice ? 'covered' : 'pending')).add(label +
            (finalInvoice ? '' : invoiceId == null ? ' — Awaiting supplier invoice' : ' — Awaiting final supplier invoice'));
    }
}
