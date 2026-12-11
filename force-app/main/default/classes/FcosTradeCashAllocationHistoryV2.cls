/** Pure, provisional projection; the caller must establish complete locked history and serialized sequence. */
public with sharing class FcosTradeCashAllocationHistoryV2 {
    public class HistoryException extends Exception {}
    public class EventScope {
        public String eventId;
        public String currencyCode;
        public String direction;
        public Decimal nativeAmount;
        public Decimal paymentUsd; // null means the event valuation is pending
        public Boolean completeHistory;
        public Boolean serializedSequenceProven;
    }
    public class Row {
        public String id;
        public String eventId;
        public Integer sequence;
        public String kind; // Applied, Reversal, or Refund
        public String invoiceId; // null for Refund
        public String reversesId;
        public String currencyCode;
        public String direction;
        public Decimal nativeAmount; // signed
        public Decimal bankNativeAmount; // signed
        public Decimal carryingUsd; // signed invoice carrying; null for Refund
        public Decimal paymentUsd; // immutable original-position amount, if previously valued
        public Decimal settlementFxUsd;
    }
    public class Entry {
        public String id;
        public Decimal paymentUsd;
        public Decimal settlementFxUsd;
        public Boolean proposed;
    }
    public class Projection {
        public Decimal nativeRemaining;
        public Decimal usdRemaining;
        public Boolean pending;
        public List<Entry> entries = new List<Entry>();
    }
    private static Boolean minor(Decimal n) { return n != null && n == n.setScale(2, RoundingMode.DOWN); }
    private static void require(Boolean condition) {
        if (!condition) throw new HistoryException('Cash history is incomplete or inconsistent; reconcile before projection.');
    }
    /** Refund USD is separately reviewed original-position evidence, never inferred from a reversal. */
    public static Projection project(EventScope event, List<Row> rows) {
        require(event != null && !String.isBlank(event.eventId) && new Set<String>{'USD','EUR','HKD'}.contains(event.currencyCode)
            && new Set<String>{'Buy','Sell'}.contains(event.direction) && minor(event.nativeAmount) && event.nativeAmount > 0
            && (event.paymentUsd == null || (minor(event.paymentUsd) && event.paymentUsd >= 0))
            && (event.currencyCode != 'USD' || event.paymentUsd == event.nativeAmount)
            && event.completeHistory == true && event.serializedSequenceProven == true && rows != null && rows.size() <= 200);
        Projection p = new Projection();
        p.nativeRemaining = event.nativeAmount;
        p.usdRemaining = event.paymentUsd;
        p.pending = event.paymentUsd == null;
        Map<String, Row> applications = new Map<String, Row>();
        Map<String, Decimal> effectiveUsd = new Map<String, Decimal>();
        Set<String> ids = new Set<String>();
        Set<String> reversed = new Set<String>();
        Integer expected = 1;
        for (Row row : rows) {
            require(row != null && !String.isBlank(row.id) && !ids.contains(row.id) && row.eventId == event.eventId
                && row.sequence == expected && row.currencyCode == event.currencyCode && row.direction == event.direction
                && minor(row.nativeAmount) && row.nativeAmount != 0 && row.bankNativeAmount == row.nativeAmount);
            ids.add(row.id); expected++;
            Entry entry = new Entry(); entry.id = row.id; entry.proposed = false;
            if (row.kind == 'Applied') {
                require(row.nativeAmount > 0 && row.nativeAmount <= p.nativeRemaining && !String.isBlank(row.invoiceId)
                    && row.reversesId == null && minor(row.carryingUsd) && row.carryingUsd >= 0);
                if (event.paymentUsd == null) {
                    require(row.paymentUsd == null && row.settlementFxUsd == null);
                } else {
                    Decimal calculated = row.nativeAmount == p.nativeRemaining ? p.usdRemaining
                        : (row.nativeAmount * event.paymentUsd).divide(event.nativeAmount, 2, RoundingMode.HALF_UP);
                    require(minor(calculated) && calculated >= 0 && calculated <= p.usdRemaining);
                    // This version requires every recorded value to match the same proven sequence and locked rate.
                    require(row.paymentUsd == null || row.paymentUsd == calculated);
                    entry.paymentUsd = row.paymentUsd == null ? calculated : row.paymentUsd;
                    require(minor(entry.paymentUsd) && entry.paymentUsd >= 0 && entry.paymentUsd <= p.usdRemaining
                        && (row.nativeAmount != p.nativeRemaining || entry.paymentUsd == p.usdRemaining));
                    entry.settlementFxUsd = event.direction == 'Sell' ? entry.paymentUsd - row.carryingUsd : row.carryingUsd - entry.paymentUsd;
                    require(row.paymentUsd == null ? row.settlementFxUsd == null : row.settlementFxUsd == entry.settlementFxUsd);
                    entry.proposed = row.paymentUsd == null;
                    p.usdRemaining -= entry.paymentUsd;
                }
                p.nativeRemaining -= row.nativeAmount;
                applications.put(row.id, row); effectiveUsd.put(row.id, entry.paymentUsd);
            } else if (row.kind == 'Reversal') {
                Row original = applications.get(row.reversesId);
                require(original != null && !reversed.contains(row.reversesId) && row.invoiceId == original.invoiceId
                    && row.nativeAmount == -original.nativeAmount && row.bankNativeAmount == -original.bankNativeAmount
                    && row.carryingUsd == -original.carryingUsd);
                Decimal originalUsd = effectiveUsd.get(row.reversesId);
                if (originalUsd == null) require(row.paymentUsd == null && row.settlementFxUsd == null);
                else {
                    entry.paymentUsd = -originalUsd;
                    entry.settlementFxUsd = event.direction == 'Sell' ? entry.paymentUsd - row.carryingUsd : row.carryingUsd - entry.paymentUsd;
                    require(row.paymentUsd == null ? row.settlementFxUsd == null : row.paymentUsd == entry.paymentUsd && row.settlementFxUsd == entry.settlementFxUsd);
                    entry.proposed = row.paymentUsd == null;
                    p.usdRemaining -= entry.paymentUsd;
                }
                p.nativeRemaining -= row.nativeAmount; reversed.add(row.reversesId);
            } else if (row.kind == 'Refund') {
                require(row.nativeAmount < 0 && -row.nativeAmount <= p.nativeRemaining && row.invoiceId == null
                    && row.reversesId == null && row.carryingUsd == null && row.settlementFxUsd == null);
                // Refund consumes cash availability, unlike a signed allocation reversal.
                if (event.paymentUsd == null) require(row.paymentUsd == null);
                else {
                    require(minor(row.paymentUsd) && row.paymentUsd <= 0 && -row.paymentUsd <= p.usdRemaining
                        && (-row.nativeAmount != p.nativeRemaining || -row.paymentUsd == p.usdRemaining));
                    entry.paymentUsd = row.paymentUsd; p.usdRemaining += row.paymentUsd;
                }
                p.nativeRemaining += row.nativeAmount;
            } else require(false);
            require(p.nativeRemaining >= 0 && p.nativeRemaining <= event.nativeAmount
                && (p.usdRemaining == null || (p.usdRemaining >= 0 && p.usdRemaining <= event.paymentUsd))
                && (p.nativeRemaining != 0 || p.usdRemaining == null || p.usdRemaining == 0));
            p.entries.add(entry);
        }
        return p;
    }
}
