@IsTest
private class InvoicingQueueTest {
    @IsTest static void dueAndBdnThresholds() {
        Date today = Date.newInstance(2026, 12, 14);
        STEM__c stem = new STEM__c(Expected_Delivery_Date__c=today, Payment_Term__c='2');
        STEM_Line_Item__c line = new STEM_Line_Item__c(Unit_Buy_At__c=10);
        Map<String,Object> row = InvoicingQueue.build(stem, new List<STEM_Line_Item__c>{line}, null, today);
        System.assertEquals(true, row.get('bdn'));
        System.assertEquals(true, row.get('buyerUrgent'));
        System.assertEquals(today.addDays(1), row.get('due'));
        System.assertEquals(true, row.get('estimated'));
        System.assertEquals('Issue buyer invoice · Awaiting BDN', row.get('buyerAction'));
        stem.Invoice_Due_Date__c = today.addDays(30);
        System.assertEquals(null, InvoicingQueue.build(stem, new List<STEM_Line_Item__c>{line}, null, today));
        stem.Expected_Delivery_Date__c = today.addDays(-7);
        row = InvoicingQueue.build(stem, new List<STEM_Line_Item__c>{line}, null, today);
        System.assertEquals(true, row.get('bdnUrgent'));
    }
    @IsTest static void deliveryAndCancelledCharges() {
        Date today = Date.newInstance(2026, 12, 14);
        STEM__c stem = new STEM__c(Delivery_Date__c=today.addDays(-4));
        STEM_Line_Item__c line = new STEM_Line_Item__c(Unit_Buy_At__c=10);
        Map<String,Object> row = InvoicingQueue.build(stem, new List<STEM_Line_Item__c>{line}, null, today);
        System.assertEquals('Issue buyer invoice', row.get('buyerAction'));
        System.assertEquals(true, row.get('buyerUrgent'));
        stem.Invoice_Status__c = 'Cancelled';
        System.assertEquals(null, InvoicingQueue.build(stem, new List<STEM_Line_Item__c>{line}, null, today));
        STEM_Extra_Cost__c charge = new STEM_Extra_Cost__c(Line_Total__c=20, Line_Total_Buy__c=10);
        row = InvoicingQueue.build(stem, null, new List<STEM_Extra_Cost__c>{charge}, today);
        System.assertEquals(true, row.get('cancelled'));
        System.assertEquals(false, row.get('bdn'));
        System.assertNotEquals(null, row.get('supplierAction'));
    }

    @IsTest static void sevenDayTermAndFinalCoverage() {
        Date start = Date.newInstance(2026,12,14);
        STEM__c stem = new STEM__c(Expected_Delivery_Date__c=start, Payment_Term__c='7');
        STEM_Line_Item__c fuel = new STEM_Line_Item__c(Unit_Buy_At__c=100, Original_Supplier__c='001000000000001');
        fuel.Product__r = new Product2(Name='Marine fuel',Family='MGO');
        List<STEM_Line_Item__c> lines = new List<STEM_Line_Item__c>{fuel};
        for (Integer day : new List<Integer>{1,4,5,6,7}) {
            Map<String,Object> item = InvoicingQueue.build(stem, lines, null, start.addDays(day));
            System.assertEquals(day >= 5, item.get('bdnUrgent'));
            System.assertEquals(day >= 5, item.get('buyerUrgent'));
            System.assertEquals(start.addDays(6), item.get('due'));
        }
        stem.Delivery_Date__c = start;
        fuel.Buyer_Invoice__c = Id.valueOf(Invoice__c.SObjectType.getDescribe().getKeyPrefix() + '000000000001');
        fuel.Buyer_Invoice__r = new Invoice__c(Proforma__c=true, Deprecated__c=false);
        fuel.Supplier_Invoice__c = Id.valueOf(Supplier_Invoice__c.SObjectType.getDescribe().getKeyPrefix() + '000000000001');
        fuel.Supplier_Invoice__r = new Supplier_Invoice__c(Proforma__c=true);
        Map<String,Object> row = InvoicingQueue.build(stem, lines, null, start);
        System.assertEquals(false, row.get('bdn'));
        System.assertEquals('Issue final buyer invoice',row.get('buyerAction'));
        System.assertEquals('Awaiting final supplier invoice',row.get('supplierAction'));
        fuel.Buyer_Invoice__r.Proforma__c=false;
        fuel.Supplier_Invoice__r.Proforma__c=false;
        STEM_Extra_Cost__c charge = new STEM_Extra_Cost__c(Line_Total_Buy__c=123,Supplier__c='001000000000002');
        row = InvoicingQueue.build(stem, lines, new List<STEM_Extra_Cost__c>{charge}, start);
        System.assertEquals(2, ((List<Object>)row.get('suppliers')).size());
        System.assertEquals(null, row.get('buyerAction'));
        System.assertEquals('Awaiting supplier invoice',row.get('supplierAction'));
        System.assertEquals(null, InvoicingQueue.build(stem, lines, null, start));
    }
    @IsTest static void deliveryFloorAndPrecedence() {
        Date today = Date.newInstance(2026, 12, 14);
        Date floor = Date.newInstance(2026, 1, 1);
        STEM_Line_Item__c line = new STEM_Line_Item__c(Unit_Buy_At__c=10);
        List<STEM_Line_Item__c> lines = new List<STEM_Line_Item__c>{line};
        STEM__c stem = new STEM__c(Delivery_Date__c=floor.addDays(-1), Expected_Delivery_Date__c=today, Invoice_Date__c=today);
        System.assertEquals(null, InvoicingQueue.build(stem, lines, null, today), 'Actual delivery takes precedence over expected and invoice dates');
        stem.Delivery_Date__c = floor;
        stem.Expected_Delivery_Date__c = floor.addDays(-1);
        System.assertNotEquals(null, InvoicingQueue.build(stem, lines, null, today), 'Floor is inclusive');
        stem.Delivery_Date__c = null;
        System.assertEquals(null, InvoicingQueue.build(stem, lines, null, today), 'Old expected delivery is excluded');
        stem.Expected_Delivery_Date__c = floor;
        System.assertNotEquals(null, InvoicingQueue.build(stem, lines, null, today));
        stem.Expected_Delivery_Date__c = null;
        System.assertEquals(null, InvoicingQueue.build(stem, lines, null, today), 'Undated and unactionable is excluded');
        stem.Invoice_Status__c = 'Cancelled';
        STEM_Extra_Cost__c charge = new STEM_Extra_Cost__c(Line_Total__c=10);
        System.assertNotEquals(null, InvoicingQueue.build(stem, null, new List<STEM_Extra_Cost__c>{charge}, today), 'Undated actionable rows remain');
    }
    @IsTest static void recordedDueProductsAndHongKongDate() {
        Date today = Date.newInstance(2026, 12, 14);
        STEM__c stem = new STEM__c(Expected_Delivery_Date__c=today, Payment_Term__c='2');
        STEM_Line_Item__c line = new STEM_Line_Item__c(Unit_Buy_At__c=10);
        line.Product__r = new Product2(Name='VLSFO', Family='VLSFO');
        STEM_Extra_Cost__c charge = new STEM_Extra_Cost__c(Description__c='Agency', Line_Total__c=10);
        List<STEM_Line_Item__c> lines = new List<STEM_Line_Item__c>{line};
        List<STEM_Extra_Cost__c> charges = new List<STEM_Extra_Cost__c>{charge};
        Map<String,Object> row = InvoicingQueue.build(stem, lines, charges, today);
        System.assertEquals(null, row.get('recordedDue'));
        System.assertEquals(today.addDays(1), row.get('due'));
        System.assertEquals(true, row.get('estimated'));
        System.assertEquals(new List<String>{'Agency', 'VLSFO'}, (List<String>)row.get('products'));
        stem.Invoice_Due_Date__c = today;
        row = InvoicingQueue.build(stem, lines, charges, today);
        System.assertEquals(today, row.get('recordedDue'));
        System.assertEquals(today, row.get('due'));
        System.assertEquals(false, row.get('estimated'));
        System.assertEquals('2026-11-30', InvoicingQueue.recentFrom(Datetime.newInstanceGmt(2026, 12, 14, 15, 59, 59)));
        System.assertEquals('2026-12-01', InvoicingQueue.recentFrom(Datetime.newInstanceGmt(2026, 12, 14, 16, 0, 0)));
    }
}
