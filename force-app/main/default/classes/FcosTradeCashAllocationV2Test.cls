@IsTest
private class FcosTradeCashAllocationV2Test {
    @IsTest static void legacyAllocationReadRejectsAnyVersionedHistory() {
        Trade_Cash_Allocation__c legacy = new Trade_Cash_Allocation__c();
        FcosTradeCashStore.requireLegacyAllocations(new List<Trade_Cash_Allocation__c>{legacy});
        for (String basis : new List<String>{'cash-date-v2', 'future-basis'}) {
            Boolean rejected = false;
            try {
                FcosTradeCashStore.requireLegacyAllocations(new List<Trade_Cash_Allocation__c>{
                    legacy, new Trade_Cash_Allocation__c(FX_Valuation_Basis__c=basis)
                });
            } catch (AuraHandledException expected) { rejected = true; }
            System.assert(rejected, 'Legacy balances and replay must reject versioned allocation history.');
        }
    }
    private static final Date PAYMENT_DATE = Date.newInstance(2026, 11, 29);
    private static final Date INVOICE_DATE = PAYMENT_DATE.addDays(-3);
    private static final String RATE_ID = '12345678-abcd-4321-9876-123456789abc';

    private static Id sampleId(Schema.SObjectType objectType, String suffix) {
        return Id.valueOf(objectType.getDescribe().getKeyPrefix() + suffix);
    }

    private static Trade_Cash_Event__c cash(String direction, String currencyCode, Decimal nativeAmount, Decimal cashUsd) {
        Boolean valuedForeign = !'USD'.equals(currencyCode) && cashUsd != null;
        return new Trade_Cash_Event__c(
            Id=sampleId(Trade_Cash_Event__c.SObjectType, '000000000001'),
            STEM__c=sampleId(STEM__c.SObjectType, '000000000001'),
            Trade_FX_Side__c=sampleId(Trade_Currency_Side__c.SObjectType, '000000000001'),
            Party__c=sampleId(Account.SObjectType, '000000000001'),
            Kind__c='Payment', Direction__c=direction, FX_Valuation_Basis__c='cash-date-v2',
            Currency__c=currencyCode, FX_Native_Currency__c=currencyCode, Bank_Currency__c=currencyCode,
            Cash_Native_Amount__c=nativeAmount, Bank_Native_Amount__c=nativeAmount, Cash_USD_Amount__c=cashUsd,
            FX_Rate__c=valuedForeign ? 1.2 : null, FX_Revision__c=valuedForeign ? RATE_ID : null,
            Payment_Date__c=PAYMENT_DATE, Bank__c='Bank 1', Bank_Evidence__c='Bank statement source',
            Operation_Id__c='12345678-abcd-4321-9876-123456789abd',
            Request_Fingerprint__c='a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1');
    }

    private static SObject invoice(Trade_Cash_Event__c cash, Decimal face, Decimal carrying) {
        return invoice(cash, face, carrying, new Map<String,Object>());
    }

    // The calculation receives a queried invoice, including read-only lookups and the buyer relationship.
    private static SObject invoice(Trade_Cash_Event__c cash, Decimal face, Decimal carrying, Map<String,Object> overrides) {
        Boolean supplier = 'Buy'.equals(cash.Direction__c);
        Schema.SObjectType invoiceType = supplier ? Supplier_Invoice__c.SObjectType : Invoice__c.SObjectType;
        Map<String,Object> evidence = new Map<String,Object>{
            'Id'=>sampleId(invoiceType, '000000000001'), 'STEM__c'=>cash.STEM__c,
            'Document_FX_Side__c'=>cash.Trade_FX_Side__c, 'Invoice_Date__c'=>INVOICE_DATE,
            'FX_Valuation_Date__c'=>INVOICE_DATE, 'FX_Valuation_Basis__c'=>'invoice-date-v2',
            'FX_Native_Currency__c'=>cash.FX_Native_Currency__c, 'Document_Currency__c'=>'USD',
            'Document_Native_Amount__c'=>face
        };
        if (supplier) {
            evidence.put('Supplier__c', cash.Party__c);
            evidence.put('Invoice_Amount__c', carrying);
            evidence.put('Invoice_File__c', 'Supplier invoice file');
        } else {
            evidence.put('Amount__c', carrying);
            evidence.put('File__c', 'Buyer invoice file');
            evidence.put('STEM__r', new Map<String,Object>{
                'attributes'=>new Map<String,String>{'type'=>'STEM__c'},
                'Id'=>cash.STEM__c, 'Account__c'=>cash.Party__c
            });
        }
        if (!'USD'.equals(cash.FX_Native_Currency__c)) {
            evidence.put('Document_FX_Rate__c', 1.15);
            evidence.put('Document_FX_Revision__c', RATE_ID);
        }
        evidence.putAll(overrides);
        Type invoiceClass = supplier ? Supplier_Invoice__c.class : Invoice__c.class;
        return (SObject)JSON.deserialize(JSON.serialize(evidence), invoiceClass);
    }

    private static FcosTradeCashAllocationV2.Remaining remaining(
        Decimal cashNative, Decimal paymentUsd, Decimal invoiceNative, Decimal carryingUsd
    ) {
        FcosTradeCashAllocationV2.Remaining result = new FcosTradeCashAllocationV2.Remaining();
        result.cashNative = cashNative;
        result.bankNative = cashNative;
        result.cashUsd = paymentUsd;
        result.invoiceNative = invoiceNative;
        result.invoiceCarryingUsd = carryingUsd;
        return result;
    }

    @IsTest static void pendingUsdStillAllocatesNativeBankCashAndInvoiceCarryingValue() {
        Trade_Cash_Event__c receipt = cash('Sell', 'EUR', 100, null);
        SObject buyer = invoice(receipt, 80, 96);
        FcosTradeCashAllocationV2.Application result = FcosTradeCashAllocationV2.apply(receipt, buyer, null,
            remaining(100, null, 80, 96), 40);
        System.assertEquals(40, result.nativeAmount);
        System.assertEquals(40, result.bankNativeAmount);
        System.assertEquals(48, result.invoiceCarryingUsd);
        System.assertEquals(null, result.paymentUsd);
        System.assertEquals(null, result.settlementFxUsd);
        System.assertEquals(INVOICE_DATE, result.invoiceDate);
        System.assertEquals(PAYMENT_DATE, result.paymentDate);
        System.assertEquals('Sell', result.direction);
    }

    @IsTest static void usesVerifiedAppendOnlyPaymentUsdAndSeparateDirectionSigns() {
        for (String direction : new List<String>{'Sell', 'Buy'}) {
            Trade_Cash_Event__c event = cash(direction, 'EUR', 100, null);
            SObject expectedInvoice = invoice(event, 100, 115);
            FcosTradeValuation.ApprovedRate rate = new FcosTradeValuation.ApprovedRate('EUR/USD', RATE_ID, 1.2,
                PAYMENT_DATE, PAYMENT_DATE);
            String original = FcosTradeCashValuationV2.pendingOriginalFingerprint(event);
            FcosTradeCashValuationV2.Completion exact = FcosTradeCashValuationV2.completionFor(event, original, rate);
            Trade_Cash_Valuation__c stored = new Trade_Cash_Valuation__c(Cash_Event__c=event.Id,
                Original_Fingerprint__c=original, Completion_Fingerprint__c=exact.fingerprint, Rate_Id__c=RATE_ID,
                Rate__c=1.2, Effective_From__c=PAYMENT_DATE, Effective_To__c=PAYMENT_DATE, Cash_USD_Amount__c=120);

            FcosTradeCashAllocationV2.Application applied = FcosTradeCashAllocationV2.apply(event, expectedInvoice, stored,
                remaining(100, 120, 100, 115), 100);
            System.assertEquals(120, applied.paymentUsd);
            System.assertEquals(115, applied.invoiceCarryingUsd);
            System.assertEquals('Buy'.equals(direction) ? -5 : 5, applied.settlementFxUsd);

            FcosTradeCashAllocationV2.Application earlierStillUnreconciled = FcosTradeCashAllocationV2.apply(event,
                expectedInvoice, stored, remaining(50, null, 50, 57.50), 30);
            System.assertEquals(null, earlierStillUnreconciled.paymentUsd);
            System.assertEquals(null, earlierStillUnreconciled.settlementFxUsd);
            System.assertEquals(34.50, earlierStillUnreconciled.invoiceCarryingUsd);
        }
    }

    @IsTest static void finalNativeAmountsConsumeIndependentUsdRoundingRemainders() {
        Trade_Cash_Event__c payment = cash('Buy', 'HKD', 3, 1);
        SObject supplier = invoice(payment, 3, 0.98);
        FcosTradeCashAllocationV2.Application first = FcosTradeCashAllocationV2.apply(payment, supplier, null,
            remaining(3, 1, 3, 0.98), 1);
        System.assertEquals(0.33, first.paymentUsd);
        System.assertEquals(0.33, first.invoiceCarryingUsd);
        FcosTradeCashAllocationV2.Application finalPart = FcosTradeCashAllocationV2.apply(payment, supplier, null,
            remaining(1, 0.34, 1, 0.32), 1);
        System.assertEquals(0.34, finalPart.paymentUsd);
        System.assertEquals(0.32, finalPart.invoiceCarryingUsd);
        System.assertEquals(-0.02, finalPart.settlementFxUsd);

        Trade_Cash_Event__c cent = cash('Buy', 'HKD', 0.01, 0);
        FcosTradeCashAllocationV2.Application zeroRounded = FcosTradeCashAllocationV2.apply(cent, invoice(cent, 0.01, 0), null,
            remaining(0.01, 0, 0.01, 0), 0.01);
        System.assertEquals(0, zeroRounded.paymentUsd);
        System.assertEquals(0, zeroRounded.settlementFxUsd);
    }

    @IsTest static void reversalNegatesOnlyTheExactApplicationAndRetainsPendingAmounts() {
        Trade_Cash_Event__c event = cash('Buy', 'EUR', 100, 120);
        SObject bill = invoice(event, 100, 115);
        Trade_Cash_Allocation__c original = new Trade_Cash_Allocation__c(
            Id=sampleId(Trade_Cash_Allocation__c.SObjectType, '000000000001'),
            Cash_Event__c=event.Id, Supplier_Invoice__c=bill.Id, FX_Valuation_Basis__c='cash-date-v2', Kind__c='Applied',
            FX_Native_Currency__c='EUR', Allocated_Native_Amount__c=50, Bank_Native_Allocation__c=50,
            Invoice_Carrying_USD__c=57.50);
        FcosTradeCashAllocationV2.Application reversePending = FcosTradeCashAllocationV2.reverse(event, bill, original, false);
        System.assertEquals(original.Id, reversePending.reversesId);
        System.assertEquals(-50, reversePending.nativeAmount);
        System.assertEquals(-50, reversePending.bankNativeAmount);
        System.assertEquals(-57.50, reversePending.invoiceCarryingUsd);
        System.assertEquals(null, reversePending.paymentUsd);
        System.assertEquals(null, reversePending.settlementFxUsd);
        original.Allocated_Cash_USD__c = 60;
        original.Settlement_FX_USD__c = -2.50;
        FcosTradeCashAllocationV2.Application reversed = FcosTradeCashAllocationV2.reverse(event, bill, original, false);
        System.assertEquals(-60, reversed.paymentUsd);
        System.assertEquals(2.50, reversed.settlementFxUsd);
        try {
            FcosTradeCashAllocationV2.reverse(event, bill, original, true);
            System.assert(false, 'A reversal may occur only once.');
        } catch (FcosTradeCashAllocationV2.AllocationException expected) {
            System.assert(expected.getMessage().contains('unreversed'));
        }
    }

    @IsTest static void rejectsMismatchedScopeOverAllocationFractionalCentsAndUnprovedZero() {
        Trade_Cash_Event__c event = cash('Buy', 'EUR', 100, null);
        SObject bill = invoice(event, 75, 90);
        FcosTradeCashAllocationV2.Remaining position = remaining(100, null, 75, 90);
        reject(event, bill, position, 75.01);
        reject(event, bill, position, 1.001);
        reject(event, bill, remaining(100, 0, 75, 90), 1);
        reject(event, bill, remaining(100, null, 75, 0.01), 1);
        position.bankNative = 99;
        reject(event, bill, position, 1);
        position.bankNative = 100;
        reject(event, invoice(event, 75, 90, new Map<String,Object>{'FX_Native_Currency__c'=>'HKD'}), position, 1);
        reject(event, invoice(event, 75, 90, new Map<String,Object>{
            'Document_FX_Side__c'=>sampleId(Trade_Currency_Side__c.SObjectType, '000000000002')
        }), position, 1);
        reject(event, invoice(event, 75, 90, new Map<String,Object>{'FX_Valuation_Date__c'=>INVOICE_DATE.addDays(1)}), position, 1);
        reject(event, invoice(event, 75, 90, new Map<String,Object>{'Document_FX_Revision__c'=>null}), position, 1);
    }

    private static void reject(Trade_Cash_Event__c event, SObject invoice,
        FcosTradeCashAllocationV2.Remaining position, Decimal amount) {
        try {
            FcosTradeCashAllocationV2.apply(event, invoice, null, position, amount);
            System.assert(false, 'Invalid allocation evidence must fail closed.');
        } catch (FcosTradeCashAllocationV2.AllocationException expected) {
            System.assertNotEquals(null, expected.getMessage());
        }
    }
}
