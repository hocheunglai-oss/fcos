/** Pure allocation math for immutable invoice-date and cash-date v2 evidence. */
public with sharing class FcosTradeCashAllocationV2 {
    private static final Set<String> NATIVE_CURRENCIES = new Set<String>{'USD','EUR','HKD'};
    public class AllocationException extends Exception {}

    /** The caller derives these from the full, locked signed ledgers, including earlier reversals and refunds. */
    public class Remaining {
        public Decimal cashNative;
        public Decimal bankNative;
        /** Null while any relevant payment-date USD evidence is missing. */
        public Decimal cashUsd;
        public Decimal invoiceNative;
        public Decimal invoiceCarryingUsd;
    }

    public class Application {
        public Id eventId;
        public Id invoiceId;
        public Id reversesId;
        public Date paymentDate;
        public Date invoiceDate;
        public String direction;
        public String currencyCode;
        public Decimal nativeAmount;
        public Decimal bankNativeAmount;
        public Decimal invoiceCarryingUsd;
        public Decimal paymentUsd;
        public Decimal settlementFxUsd;
    }

    private class Scope {
        public Trade_Cash_Event__c cash;
        public SObject invoice;
        public Boolean supplier;
        public String currencyCode;
        public Decimal invoiceNative;
        public Decimal invoiceUsd;
    }

    /** Caller proves sharing, active original invoice and complete locked position before invoking. */
    public static Application apply(Trade_Cash_Event__c cash, SObject invoice, Trade_Cash_Valuation__c completion,
        Remaining remaining, Decimal nativeAmount) {
        Scope scope = exactScope(cash, invoice);
        Decimal originalCashUsd = completion == null ? cash.Cash_USD_Amount__c
            : FcosTradeCashValuationV2.storedCompletion(cash, completion).valuation.accountingUsd;
        if (remaining == null || !minor(nativeAmount) || nativeAmount <= 0
            || !within(remaining.cashNative, cash.Cash_Native_Amount__c)
            || remaining.bankNative != remaining.cashNative
            || !within(remaining.invoiceNative, scope.invoiceNative)
            || !within(remaining.invoiceCarryingUsd, scope.invoiceUsd)
            || (remaining.invoiceNative == 0 && remaining.invoiceCarryingUsd != 0)
            || (remaining.invoiceNative == scope.invoiceNative && remaining.invoiceCarryingUsd != scope.invoiceUsd)
            || (remaining.cashUsd != null && (!within(remaining.cashUsd, originalCashUsd)
                || (remaining.cashNative == 0 && remaining.cashUsd != 0)
                || (remaining.cashNative == cash.Cash_Native_Amount__c && remaining.cashUsd != originalCashUsd)))
            || ('USD'.equals(scope.currencyCode) && (remaining.cashUsd != remaining.cashNative
                || remaining.invoiceCarryingUsd != remaining.invoiceNative))
            || nativeAmount > remaining.cashNative || nativeAmount > remaining.invoiceNative) {
            throw new AllocationException('Reconcile the exact native bank, cash and invoice balances before allocating.');
        }

        Application result = application(scope);
        result.nativeAmount = nativeAmount.setScale(2);
        result.bankNativeAmount = result.nativeAmount;
        result.invoiceCarryingUsd = portion(nativeAmount, remaining.invoiceNative, remaining.invoiceCarryingUsd,
            scope.invoiceNative, scope.invoiceUsd);
        result.paymentUsd = remaining.cashUsd == null ? null : portion(nativeAmount, remaining.cashNative,
            remaining.cashUsd, cash.Cash_Native_Amount__c, originalCashUsd);
        result.settlementFxUsd = settlement(scope.supplier, result.invoiceCarryingUsd, result.paymentUsd);
        return result;
    }

    /** The caller proves the exact application has not already been reversed under its locks. */
    public static Application reverse(Trade_Cash_Event__c cash, SObject invoice, Trade_Cash_Allocation__c original,
        Boolean alreadyReversed) {
        Scope scope = exactScope(cash, invoice);
        String parentField = scope.supplier ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
        String otherParent = scope.supplier ? 'Buyer_Invoice__c' : 'Supplier_Invoice__c';
        if (alreadyReversed != false || original == null || original.Id == null
            || !FcosTradeValuation.CASH_BASIS.equals(original.FX_Valuation_Basis__c) || !'Applied'.equals(original.Kind__c)
            || original.Reverses_Allocation__c != null || original.Cash_Event__c != cash.Id
            || original.get(parentField) != invoice.Id || original.get(otherParent) != null
            || !scope.currencyCode.equals(original.FX_Native_Currency__c)
            || !within(original.Allocated_Native_Amount__c, cash.Cash_Native_Amount__c)
            || original.Allocated_Native_Amount__c <= 0 || original.Allocated_Native_Amount__c > scope.invoiceNative
            || original.Bank_Native_Allocation__c != original.Allocated_Native_Amount__c
            || !within(original.Invoice_Carrying_USD__c, scope.invoiceUsd)
            || (original.Allocated_Cash_USD__c != null && (!minor(original.Allocated_Cash_USD__c)
                || original.Allocated_Cash_USD__c < 0))
            || ('USD'.equals(scope.currencyCode) && (original.Invoice_Carrying_USD__c != original.Allocated_Native_Amount__c
                || original.Allocated_Cash_USD__c != original.Allocated_Native_Amount__c))
            || original.Settlement_FX_USD__c != settlement(scope.supplier,
                original.Invoice_Carrying_USD__c, original.Allocated_Cash_USD__c)) {
            throw new AllocationException('Reverse only the exact unreversed application and its original carrying evidence.');
        }
        Application result = application(scope);
        result.reversesId = original.Id;
        result.nativeAmount = -original.Allocated_Native_Amount__c;
        result.bankNativeAmount = -original.Bank_Native_Allocation__c;
        result.invoiceCarryingUsd = -original.Invoice_Carrying_USD__c;
        result.paymentUsd = original.Allocated_Cash_USD__c == null ? null : -original.Allocated_Cash_USD__c;
        result.settlementFxUsd = original.Settlement_FX_USD__c == null ? null : -original.Settlement_FX_USD__c;
        return result;
    }

    private static Scope exactScope(Trade_Cash_Event__c cash, SObject invoice) {
        if (cash == null || cash.Id == null || invoice == null || invoice.Id == null
            || (invoice.getSObjectType() != Invoice__c.SObjectType && invoice.getSObjectType() != Supplier_Invoice__c.SObjectType)) {
            throw new AllocationException('Select one actual cash event and one issued invoice.');
        }
        Boolean supplier = invoice.getSObjectType() == Supplier_Invoice__c.SObjectType;
        String direction = supplier ? 'Buy' : 'Sell';
        SObject buyerStem = supplier ? null : invoice.getSObject('STEM__r');
        Id partyId = supplier ? (Id)invoice.get('Supplier__c') : (buyerStem == null ? null : (Id)buyerStem.get('Account__c'));
        String currencyCode = (String)invoice.get('FX_Native_Currency__c');
        if (!FcosTradeValuation.CASH_BASIS.equals(cash.FX_Valuation_Basis__c) || !'Payment'.equals(cash.Kind__c)
            || cash.Original_Cash_Event__c != null || cash.Payment_Date__c == null
            || !FcosTradeValuation.INVOICE_BASIS.equals((String)invoice.get('FX_Valuation_Basis__c'))
            || invoice.get('Invoice_Date__c') == null || invoice.get('Invoice_Date__c') != invoice.get('FX_Valuation_Date__c')
            || invoice.get('Proforma__c') == true || (!supplier && invoice.get('Deprecated__c') == true)
            || invoice.get(supplier ? 'Original_Supplier_Invoice__c' : 'Original_Invoice__c') != null
            || String.isBlank((String)invoice.get(supplier ? 'Invoice_File__c' : 'File__c'))
            || partyId == null || cash.Party__c != partyId || cash.STEM__c == null || cash.STEM__c != invoice.get('STEM__c')
            || cash.Trade_FX_Side__c == null || cash.Trade_FX_Side__c != invoice.get('Document_FX_Side__c')
            || !direction.equals(cash.Direction__c) || !NATIVE_CURRENCIES.contains(currencyCode)
            || !currencyCode.equals(cash.Currency__c) || !currencyCode.equals(cash.FX_Native_Currency__c)
            || !currencyCode.equals(cash.Bank_Currency__c) || !'USD'.equals((String)invoice.get('Document_Currency__c'))) {
            throw new AllocationException('Cash and the issued invoice must use the same v2 STEM, counterparty, side, direction and native currency.');
        }

        Decimal invoiceNative = (Decimal)invoice.get('Document_Native_Amount__c');
        Decimal invoiceUsd = (Decimal)invoice.get(supplier ? 'Invoice_Amount__c' : 'Amount__c');
        Boolean usd = 'USD'.equals(currencyCode);
        Boolean cashPending = cash.Cash_USD_Amount__c == null;
        if (!snapshotRate((Decimal)invoice.get('Document_FX_Rate__c'), (String)invoice.get('Document_FX_Revision__c'), !usd)
            || !snapshotRate(cash.FX_Rate__c, cash.FX_Revision__c, !usd && !cashPending)
            || !minor(cash.Cash_Native_Amount__c) || cash.Cash_Native_Amount__c <= 0
            || cash.Bank_Native_Amount__c != cash.Cash_Native_Amount__c
            || !minor(invoiceNative) || invoiceNative <= 0 || !minor(invoiceUsd) || invoiceUsd < 0
            || (cash.Cash_USD_Amount__c != null && (!minor(cash.Cash_USD_Amount__c) || cash.Cash_USD_Amount__c < 0))
            || (usd && (invoiceUsd != invoiceNative || cash.Cash_USD_Amount__c != cash.Cash_Native_Amount__c))) {
            throw new AllocationException('The immutable bank, cash and invoice snapshots do not reconcile.');
        }
        Scope result = new Scope();
        result.cash = cash;
        result.invoice = invoice;
        result.supplier = supplier;
        result.currencyCode = currencyCode;
        result.invoiceNative = invoiceNative;
        result.invoiceUsd = invoiceUsd;
        return result;
    }

    private static Application application(Scope scope) {
        Application result = new Application();
        result.eventId = scope.cash.Id;
        result.invoiceId = scope.invoice.Id;
        result.paymentDate = scope.cash.Payment_Date__c;
        result.invoiceDate = (Date)scope.invoice.get('Invoice_Date__c');
        result.direction = scope.cash.Direction__c;
        result.currencyCode = scope.currencyCode;
        return result;
    }

    private static Boolean snapshotRate(Decimal rate, String revision, Boolean foreignApprovalRequired) {
        if (!foreignApprovalRequired) return rate == null && revision == null;
        return rate != null && rate > 0 && rate <= 100 && rate == rate.setScale(6, RoundingMode.DOWN)
            && !String.isBlank(revision)
            && Pattern.matches('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}', revision);
    }

    private static Boolean minor(Decimal value) {
        return value != null && value == value.setScale(2, RoundingMode.HALF_UP);
    }

    private static Boolean within(Decimal value, Decimal maximum) {
        return minor(value) && maximum != null && value >= 0 && value <= maximum;
    }

    private static Decimal portion(Decimal nativeAmount, Decimal nativeRemaining, Decimal usdRemaining,
        Decimal originalNative, Decimal originalUsd) {
        if (nativeAmount == nativeRemaining) return usdRemaining.setScale(2);
        Decimal rounded = (nativeAmount * originalUsd).divide(originalNative, 2, RoundingMode.HALF_UP);
        if (rounded > usdRemaining) {
            throw new AllocationException('Reconcile the remaining USD rounding balance before allocating.');
        }
        return rounded;
    }

    private static Decimal settlement(Boolean supplier, Decimal carryingUsd, Decimal paymentUsd) {
        if (paymentUsd == null) return null;
        return supplier ? carryingUsd - paymentUsd : paymentUsd - carryingUsd;
    }
}
