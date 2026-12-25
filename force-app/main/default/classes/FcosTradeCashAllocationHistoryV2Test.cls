@IsTest
private class FcosTradeCashAllocationHistoryV2Test {
    private static FcosTradeCashAllocationHistoryV2.EventScope scope(Decimal nativeAmount, Decimal usd, String direction) {
        FcosTradeCashAllocationHistoryV2.EventScope e = new FcosTradeCashAllocationHistoryV2.EventScope();
        e.eventId = 'event'; e.currencyCode = 'HKD'; e.direction = direction;
        e.nativeAmount = nativeAmount; e.paymentUsd = usd; e.completeHistory = true; e.serializedSequenceProven = true;
        return e;
    }
    private static FcosTradeCashAllocationHistoryV2.Row row(String id, Integer seq, String kind, Decimal nativeAmount, Decimal carrying) {
        FcosTradeCashAllocationHistoryV2.Row r = new FcosTradeCashAllocationHistoryV2.Row();
        r.id = id; r.sequence = seq; r.kind = kind; r.eventId = 'event'; r.currencyCode = 'HKD'; r.direction = 'Buy';
        r.invoiceId = 'invoice'; r.nativeAmount = nativeAmount; r.bankNativeAmount = nativeAmount; r.carryingUsd = carrying;
        return r;
    }
    @IsTest static void finalRoundingAndReversal() {
        FcosTradeCashAllocationHistoryV2.Row a = row('a', 1, 'Applied', 1, 0.33); a.paymentUsd = 0.33; a.settlementFxUsd = 0;
        FcosTradeCashAllocationHistoryV2.Row b = row('b', 2, 'Applied', 1, 0.33);
        FcosTradeCashAllocationHistoryV2.Row reversal = row('r', 3, 'Reversal', -1, -0.33); reversal.reversesId = 'a';
        FcosTradeCashAllocationHistoryV2.Row c = row('c', 4, 'Applied', 2, 0.65);
        FcosTradeCashAllocationHistoryV2.Projection p = FcosTradeCashAllocationHistoryV2.project(scope(3, 1, 'Buy'),
            new List<FcosTradeCashAllocationHistoryV2.Row>{a,b,reversal,c});
        System.assertEquals(0, p.nativeRemaining); System.assertEquals(0, p.usdRemaining);
        System.assertEquals(0.33, p.entries[1].paymentUsd); System.assertEquals(-0.33, p.entries[2].paymentUsd);
        System.assertEquals(0.67, p.entries[3].paymentUsd); System.assertEquals(-0.02, p.entries[3].settlementFxUsd);
        System.assertEquals(false, p.entries[0].proposed); System.assertEquals(true, p.entries[3].proposed);
    }
    @IsTest static void pendingAndRefundEvidence() {
        FcosTradeCashAllocationHistoryV2.Row a = row('a', 1, 'Applied', 1, 0.33);
        FcosTradeCashAllocationHistoryV2.Projection p = FcosTradeCashAllocationHistoryV2.project(scope(3, null, 'Buy'), new List<FcosTradeCashAllocationHistoryV2.Row>{a});
        System.assertEquals(true, p.pending); System.assertEquals(null, p.usdRemaining); System.assertEquals(null, p.entries[0].paymentUsd);
        FcosTradeCashAllocationHistoryV2.Row refund = row('refund', 2, 'Refund', -2, null);
        refund.invoiceId = null; refund.paymentUsd = -0.67;
        p = FcosTradeCashAllocationHistoryV2.project(scope(3, 1, 'Buy'), new List<FcosTradeCashAllocationHistoryV2.Row>{a,refund});
        System.assertEquals(0, p.nativeRemaining); System.assertEquals(0, p.usdRemaining);
        refund.paymentUsd = null;
        try { FcosTradeCashAllocationHistoryV2.project(scope(3, 1, 'Buy'), new List<FcosTradeCashAllocationHistoryV2.Row>{a,refund}); System.assert(false); }
        catch (FcosTradeCashAllocationHistoryV2.HistoryException expected) { System.assertNotEquals(null, expected); }
    }
    @IsTest static void rejectsIncompleteAndBadReversals() {
        FcosTradeCashAllocationHistoryV2.Row a = row('a', 1, 'Applied', 1, 0.33);
        FcosTradeCashAllocationHistoryV2.Row reversal = row('r', 2, 'Reversal', -1, -0.33); reversal.reversesId = 'a';
        FcosTradeCashAllocationHistoryV2.Row duplicate = row('r2', 3, 'Reversal', -1, -0.33); duplicate.reversesId = 'a';
        try { FcosTradeCashAllocationHistoryV2.project(scope(3, 1, 'Buy'), new List<FcosTradeCashAllocationHistoryV2.Row>{a,reversal,duplicate}); System.assert(false); }
        catch (FcosTradeCashAllocationHistoryV2.HistoryException expected) { System.assertNotEquals(null, expected); }
        FcosTradeCashAllocationHistoryV2.EventScope e = scope(3, 1, 'Buy'); e.serializedSequenceProven = false;
        try { FcosTradeCashAllocationHistoryV2.project(e, new List<FcosTradeCashAllocationHistoryV2.Row>{a}); System.assert(false); }
        catch (FcosTradeCashAllocationHistoryV2.HistoryException expected) { System.assertNotEquals(null, expected); }
        e.serializedSequenceProven = true; a.sequence = 2;
        try { FcosTradeCashAllocationHistoryV2.project(e, new List<FcosTradeCashAllocationHistoryV2.Row>{a}); System.assert(false); }
        catch (FcosTradeCashAllocationHistoryV2.HistoryException expected) { System.assertNotEquals(null, expected); }
    }
}
