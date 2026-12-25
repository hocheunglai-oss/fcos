public without sharing class VariableChargeInvoiceReadinessService {
    private static final String BUYER_FINGERPRINT_API_VERSION = '67.0';
    private static final String LEGACY_BUYER_FINGERPRINT_API_VERSION = '68.0';
    public static final String FCOS_URL_PREFIX = 'https://fcos.fcuno.com/payment-collections?tab=variable-charges&stemId=';
    public static final Date STEM_CREATED_FROM = Date.newInstance(2026, 1, 1);
    private static final Decimal ANCHORAGE_BUYER_RATE_USD = 0.002;
    private static final String ANCHORAGE_BUYER_CALCULATION_VERSION = 'hk-buyer-nrt-hour-2026-v1';
    private static Boolean invalidationInProgress = false;
    public static Boolean isRevokingEvidence() { return invalidationInProgress; }

    public class Readiness {
        @AuraEnabled public Boolean ready { get; set; }
        @AuraEnabled public Boolean requiresVariableChargeReview { get; set; }
        @AuraEnabled public String reason { get; set; }
        @AuraEnabled public String fcosUrl { get; set; }
        @AuraEnabled public Id stemId { get; set; }
        @AuraEnabled public Id supplierId { get; set; }
        @AuraEnabled public Boolean deliveryRequired { get; set; }
        @AuraEnabled public String actionBasis { get; set; }
        @AuraEnabled public Date actionBasisDate { get; set; }
        @AuraEnabled public Date actionableOn { get; set; }
        @AuraEnabled public Boolean pendingBuyerApproval { get; set; }
        @AuraEnabled public List<Id> blockingBuyerSupplierIds { get; set; }

        public Readiness(Boolean ready, Boolean required, String reason, Id stemId, Id supplierId) {
            this.ready = ready;
            this.pendingBuyerApproval = false;
            this.requiresVariableChargeReview = required;
            this.reason = reason;
            this.stemId = stemId;
            this.supplierId = supplierId;
            this.fcosUrl = stemId == null ? null : FCOS_URL_PREFIX + String.valueOf(stemId);
        }
    }

    public class Actionability {
        public Boolean hasProductLineItems;
        public Boolean deliveryRequired;
        public String actionBasis;
        public Date actionBasisDate;
        public Date actionableOn;
        public Boolean ready;
    }

    private class SupplierContext {
        public STEM__c stem;
        public Account supplier;
        public STEM_Variable_Charge_Supplier__c stage;
        public Boolean exactSupplier;
        public Boolean required;
    }

    @TestVisible
    private static Boolean isVariableChargeAccount(Account account) {
        return account != null && (account.Is_Agent__c == true || account.Is_Variable__c == true);
    }

    @AuraEnabled(cacheable=false)
    public static Readiness getBuyerReadiness(String stemId) {
        return readBuyerReadiness(stemId, false);
    }

    public static Readiness getBuyerInvoiceTabReadiness(String stemId) {
        return readBuyerReadiness(stemId, true);
    }

    private static Readiness readBuyerReadiness(String stemId, Boolean collectBlockers) {
        Id parsedStemId = safeId(stemId);
        if (parsedStemId == null) return blocked('Select a valid STEM before checking invoice readiness.', null, null, true);
        try {
            return evaluateBuyer(parsedStemId, collectBlockers);
        } catch (Exception ex) {
            return blocked('Invoice readiness could not be checked. Refresh, then open the FCOS task if the problem continues.', parsedStemId, null, true);
        }
    }

    @AuraEnabled(cacheable=false)
    public static Readiness getSupplierReadiness(String stemId, String supplierId) {
        Id parsedStemId = safeId(stemId), parsedSupplierId = safeId(supplierId);
        if (parsedStemId == null || parsedSupplierId == null) {
            return blocked('A valid STEM and exact Supplier Account are required.', parsedStemId, parsedSupplierId, true);
        }
        try {
            return evaluateSupplier(parsedStemId, parsedSupplierId);
        } catch (Exception ex) {
            return blocked('Supplier Invoice readiness could not be checked. Refresh, then open the FCOS task if the problem continues.', parsedStemId, parsedSupplierId, true);
        }
    }

    @AuraEnabled
    public static FcosTradeDocumentService.DocumentReview previewSupplierTradingDocument(Id stemId,Id supplierId,List<Id> lineIds) {
        return FcosTradeDocumentService.previewForLegacyController(stemId,'Buy',supplierId,lineIds);
    }

    public static Readiness evaluateSupplier(Id stemId, Id supplierId) {
        SupplierContext context = loadSupplierContext(stemId, supplierId);
        if (context == null || context.stem == null) return blocked('The STEM could not be found.', stemId, supplierId, true);
        if (context.exactSupplier != true) return blocked('The selected Account is not an active exact supplier on this STEM.', stemId, supplierId, true);
        if (context.required != true) return new Readiness(true, false, null, stemId, supplierId);
        Actionability actionability = calculateActionability(context.stem, context.stem.STEM_Line_Items__r);
        if (actionability.ready != true) {
            return blockedForActionability(actionability, stemId, supplierId, true);
        }
        String currencyProblem = agentCurrencyProblem(stemId, supplierId);
        if (String.isNotBlank(currencyProblem)) return blocked(currencyProblem, stemId, supplierId, true);
        String bundleProblem = hongKongBundleProblem(stemId, supplierId, true);
        if (String.isNotBlank(bundleProblem)) return blocked(bundleProblem, stemId, supplierId, true);
        String anchorageProblem = hongKongAnchorageProblem(stemId, supplierId, true);
        if (String.isNotBlank(anchorageProblem)) return blocked(anchorageProblem, stemId, supplierId, true);
        if (context.stage == null || context.stage.Supplier_Status__c != 'Verified') {
            return blocked('Confirm ' + context.supplier.Name + ' costs in FCOS before creating this Supplier Invoice.', stemId, supplierId, true);
        }
        String currentFingerprint = supplierFingerprint(stemId, supplierId);
        if (String.isBlank(context.stage.Reviewed_Source_Fingerprint__c)
            || context.stage.Reviewed_Source_Fingerprint__c != currentFingerprint) {
            return blocked(context.supplier.Name + ' costs changed. Confirm them again in FCOS before creating this Supplier Invoice.', stemId, supplierId, true);
        }
        return withActionability(new Readiness(true, true, null, stemId, supplierId), actionability);
    }

    public static Readiness evaluateTaskActionability(Id stemId) {
        List<STEM__c> stems = [
            SELECT Id, CreatedDate, Delivery_Date__c,
                ETA_Start_Date__c, ETA_End_Date__c, ETB_Start_Date__c, ETB_End_Date__c,
                ETCD_Start_Date__c, ETCD_End_Date__c, ETD_Start_Date__c, ETD_End_Date__c,
                (SELECT BDN_Delivery_Date__c FROM STEM_Line_Items__r WHERE Cancelled__c = false)
            FROM STEM__c WHERE Id = :stemId LIMIT 1
        ];
        if (stems.isEmpty()) return blocked('The STEM could not be found.', stemId, null, true);
        STEM__c stem = stems[0];
        if (stem.CreatedDate.date() < STEM_CREATED_FROM) return new Readiness(true, false, null, stemId, null);
        Actionability actionability = calculateActionability(stem, stem.STEM_Line_Items__r);
        return actionability.ready == true
            ? withActionability(new Readiness(true, true, null, stemId, null), actionability)
            : blockedForActionability(actionability, stemId, null, true);
    }

    public static Readiness evaluateBuyer(Id stemId) {
        return evaluateBuyer(stemId, false);
    }

    private static Readiness evaluateBuyer(Id stemId, Boolean collectBlockers) {
        List<STEM__c> stems = [
            SELECT Id, CreatedDate, Delivery_Date__c,
                ETA_Start_Date__c, ETA_End_Date__c, ETB_Start_Date__c, ETB_End_Date__c,
                ETCD_Start_Date__c, ETCD_End_Date__c, ETD_Start_Date__c, ETD_End_Date__c,
                Variable_Charges_Confirmed__c,
                (SELECT BDN_Delivery_Date__c, Original_Supplier__c, Original_Supplier__r.Is_Agent__c,
                    Original_Supplier__r.Is_Variable__c,
                    Original_Supplier__r.Inactive_Suspended__c
                 FROM STEM_Line_Items__r
                 WHERE Cancelled__c = false),
                (SELECT Supplier__c, Supplier__r.Is_Agent__c,
                    Supplier__r.Is_Variable__c,
                    Supplier__r.Inactive_Suspended__c
                 FROM STEM_Extra_Costs__r
                 WHERE Cancelled__c = false AND Supplier__c != null),
                (SELECT Supplier__c, Manual_Review_Required__c
                 FROM Variable_Charge_Suppliers__r)
            FROM STEM__c WHERE Id = :stemId LIMIT 1
        ];
        if (stems.isEmpty()) return blocked('The STEM could not be found.', stemId, null, true);
        STEM__c stem = stems[0];
        if (stem.CreatedDate.date() < STEM_CREATED_FROM) return new Readiness(true, false, null, stemId, null);
        Set<Id> exactIds = new Set<Id>();
        Set<Id> requiredIds = new Set<Id>();
        for (STEM_Line_Item__c lineItem : stem.STEM_Line_Items__r) {
            if (lineItem.Original_Supplier__c == null) continue;
            if (lineItem.Original_Supplier__r?.Inactive_Suspended__c == true) continue;
            exactIds.add(lineItem.Original_Supplier__c);
            if (isVariableChargeAccount(lineItem.Original_Supplier__r)) requiredIds.add(lineItem.Original_Supplier__c);
        }
        for (STEM_Extra_Cost__c extraCost : stem.STEM_Extra_Costs__r) {
            if (extraCost.Supplier__r?.Inactive_Suspended__c == true) continue;
            exactIds.add(extraCost.Supplier__c);
            if (isVariableChargeAccount(extraCost.Supplier__r)) requiredIds.add(extraCost.Supplier__c);
        }
        for (STEM_Variable_Charge_Supplier__c stage : stem.Variable_Charge_Suppliers__r) {
            if (stage.Manual_Review_Required__c == true && exactIds.contains(stage.Supplier__c)) requiredIds.add(stage.Supplier__c);
        }
        if (requiredIds.isEmpty()) return new Readiness(true, false, null, stemId, null);
        Actionability actionability = calculateActionability(stem, stem.STEM_Line_Items__r);
        if (actionability.ready != true) {
            return blockedForActionability(actionability, stemId, null, true);
        }
        Readiness firstBlocker;
        List<Id> approvalBlockers = new List<Id>();
        for (Id supplierId : requiredIds) {
            Readiness buyerSideReadiness = evaluateBuyerSupplier(stemId, supplierId);
            if (buyerSideReadiness.ready == true) continue;
            if (!collectBlockers) return buyerSideReadiness;
            if (firstBlocker == null) firstBlocker = buyerSideReadiness;
            if (buyerSideReadiness.pendingBuyerApproval == true) approvalBlockers.add(supplierId);
        }
        if (firstBlocker != null) {
            approvalBlockers.sort();
            firstBlocker.pendingBuyerApproval = !approvalBlockers.isEmpty();
            firstBlocker.blockingBuyerSupplierIds = approvalBlockers;
            return firstBlocker;
        }
        if (stem.Variable_Charges_Confirmed__c != true) {
            return blocked('The supplier buyer-charge approvals match the current data. '
                + 'The STEM-level Buyer Charges Confirmed flag is off. Amend and approve the Buyer Leg in FCOS before creating the final Buyer Invoice.',
                stemId, null, true);
        }
        return withActionability(new Readiness(true, true, null, stemId, null), actionability);
    }

    public static Readiness evaluateBuyerSupplier(Id stemId, Id supplierId) {
        SupplierContext context = loadSupplierContext(stemId, supplierId);
        if (context == null || context.stem == null) return blocked('The STEM could not be found.', stemId, supplierId, true);
        if (context.exactSupplier != true) return blocked('The selected Account is not an active exact supplier on this STEM.', stemId, supplierId, true);
        if (context.required != true) return new Readiness(true, false, null, stemId, supplierId);
        Actionability actionability = calculateActionability(context.stem, context.stem.STEM_Line_Items__r);
        if (actionability.ready != true) return blockedForActionability(actionability, stemId, supplierId, true);
        String bundleProblem = hongKongBundleProblem(stemId, supplierId, false);
        if (String.isNotBlank(bundleProblem)) return blocked(bundleProblem, stemId, supplierId, true);
        String anchorageProblem = hongKongAnchorageProblem(stemId, supplierId, false);
        if (String.isNotBlank(anchorageProblem)) return blocked(anchorageProblem, stemId, supplierId, true);
        if (context.stage == null || context.stage.Buyer_Charge_Status__c != 'Verified') {
            return blockedBuyerApproval('Confirm ' + context.supplier.Name + ' buyer charges in FCOS before creating the final Buyer Invoice.', stemId, supplierId);
        }
        String approvedFingerprint = context.stage.Buyer_Charge_Reviewed_Source_Fingerprint__c;
        if (String.isBlank(approvedFingerprint)) {
            return blockedBuyerApproval('The saved buyer-charge approval for ' + context.supplier.Name
                + ' is missing its fingerprint. Amend and approve the Buyer Leg in FCOS.', stemId, supplierId);
        }
        if (matchingBuyerChargeFingerprint(stemId, supplierId, approvedFingerprint) == null) {
            return blockedBuyerApproval('The saved buyer-charge fingerprint for ' + context.supplier.Name
                + ' differs from the fingerprint of the current delivery, product and charge inputs. '
                + 'This approval only stores the fingerprint. Review the current inputs in FCOS, then amend and approve the Buyer Leg.',
                stemId, supplierId);
        }
        return withActionability(new Readiness(true, true, null, stemId, supplierId), actionability);
    }

    public static void assertFinalBuyerInvoiceAllowed(Id stemId) {
        Readiness readiness = evaluateBuyer(stemId);
        if (readiness.ready != true) throw messageException(readiness.reason);
    }

    public static Boolean hasFinalBuyerInvoice(Id stemId) {
        if (stemId == null) return false;
        for (Invoice__c invoice : [
            SELECT Id, Name, Proforma__c
            FROM Invoice__c
            WHERE STEM__c = :stemId
        ]) if (isFinalBuyerInvoice(invoice)) return true;
        return false;
    }

    public static Boolean hasSupplierInvoice(Id stemId, Id supplierId) {
        if (stemId == null || supplierId == null) return false;
        return [
            SELECT COUNT()
            FROM Supplier_Invoice__c
            WHERE STEM__c = :stemId AND Supplier__c = :supplierId AND Proforma__c = false
        ] > 0;
    }

    public static void assertPersistedInvoicesAllowed(Set<Id> invoiceIds) {
        if (invoiceIds == null || invoiceIds.isEmpty()) return;
        List<Invoice__c> invoices = [SELECT Id, Name, STEM__c, Proforma__c FROM Invoice__c WHERE Id IN :invoiceIds];
        if (invoices.size() != invoiceIds.size()) throw messageException('Final buyer invoice readiness could not be verified.');
        assertInvoiceRecordsAllowed(invoices);
    }

    public static void assertInvoiceRecordsAllowed(List<Invoice__c> invoices) {
        if (invoices == null) return;
        for (Invoice__c invoice : invoices) if (isFinalBuyerInvoice(invoice)) {
            assertFinalBuyerInvoiceAllowed(invoice.STEM__c);
            // Inserts cannot supply their own historical approval snapshot.
            if (invoice.Id == null) invoice.Buyer_Charge_Snapshot__c = null;
        }
    }

    public static void assertInvoiceTransitionsAllowed(Map<Id, Invoice__c> newMap, Map<Id, Invoice__c> oldMap) {
        if (newMap == null) return;
        for (Invoice__c invoice : newMap.values()) {
            Invoice__c oldInvoice = oldMap == null ? null : oldMap.get(invoice.Id);
            if (oldInvoice == null) assertInvoiceRecordsAllowed(new List<Invoice__c>{invoice});
            else BuyerInvoiceApprovalService.beforeUpdate(invoice, oldInvoice);
        }
    }

    public static void assertSupplierInvoiceTransitionsAllowed(List<Supplier_Invoice__c> newRecords, Map<Id, Supplier_Invoice__c> oldMap) {
        if (newRecords == null) return;
        for (Supplier_Invoice__c invoice : newRecords) {
            Supplier_Invoice__c oldInvoice = oldMap == null ? null : oldMap.get(invoice.Id);
            Boolean consequential = oldInvoice == null
                || invoice.STEM__c != oldInvoice.STEM__c
                || invoice.Supplier__c != oldInvoice.Supplier__c;
            if (!consequential || invoice.STEM__c == null || invoice.Supplier__c == null) continue;
            Readiness readiness = evaluateSupplier(invoice.STEM__c, invoice.Supplier__c);
            if (readiness.ready != true) invoice.addError(readiness.reason + ' ' + readiness.fcosUrl);
        }
    }

    public static void assertHongKongBundleConfirmationReady(Id stemId, Id supplierId, Set<String> sides) {
        if (sides == null || sides.isEmpty()) return;
        String currencyProblem = agentCurrencyProblem(stemId, supplierId);
        if (String.isNotBlank(currencyProblem)) throw messageException(currencyProblem);
        if (sides.contains('cost')) {
            String costProblem = hongKongBundleProblem(stemId, supplierId, true);
            if (String.isNotBlank(costProblem)) throw messageException(costProblem);
            String anchorageCostProblem = hongKongAnchorageProblem(stemId, supplierId, true);
            if (String.isNotBlank(anchorageCostProblem)) throw messageException(anchorageCostProblem);
        }
        if (sides.contains('buyer_charge')) {
            String buyerProblem = hongKongBundleProblem(stemId, supplierId, false);
            if (String.isNotBlank(buyerProblem)) throw messageException(buyerProblem);
            String anchorageBuyerProblem = hongKongAnchorageProblem(stemId, supplierId, false);
            if (String.isNotBlank(anchorageBuyerProblem)) throw messageException(anchorageBuyerProblem);
        }
    }

    @TestVisible
    private static String agentCurrencyProblem(Id stemId, Id supplierId) {
        List<STEM__c> stems = [
            SELECT Id, Port__r.Name, Port__r.Country__c
            FROM STEM__c WHERE Id = :stemId LIMIT 1
        ];
        if (stems.isEmpty() || !isHongKongPort(stems[0])) return null;
        List<Account> suppliers = [
            SELECT Id, Is_Agent__c, Agency_Fee_Currency__c
            FROM Account WHERE Id = :supplierId LIMIT 1
        ];
        if (suppliers.isEmpty() || suppliers[0].Is_Agent__c != true) return null;
        String requiredCurrency = suppliers[0].Agency_Fee_Currency__c;
        if (requiredCurrency != 'USD' && requiredCurrency != 'HKD') {
            return 'Set the Agreed Agency Fee Currency on the supplier Account before reviewing its costs.';
        }
        for (STEM_Extra_Cost__c row : [
            SELECT Id, Product2Id__r.Name, Unit_Cost__c, Lumpsum_Cost__c,
                Supplier_Cost_Input_Currency__c, Supplier_Cost_Input_Value__c,
                Supplier_Cost_USD_HKD_Rate__c
            FROM STEM_Extra_Cost__c
            WHERE STEM__c = :stemId AND Supplier__c = :supplierId AND Cancelled__c = false
        ]) {
            Decimal storedUsd = row.Lumpsum_Cost__c != null ? row.Lumpsum_Cost__c : row.Unit_Cost__c;
            Decimal inputValue = row.Supplier_Cost_Input_Value__c;
            Decimal rate = row.Supplier_Cost_USD_HKD_Rate__c;
            String productName = displayProductName(row.Product2Id__r?.Name);
            if (row.Supplier_Cost_Input_Currency__c != requiredCurrency || inputValue == null
                || rate == null || rate <= 0 || storedUsd == null) {
                return productName + ' must be reviewed in the supplier Account\'s agreed ' + requiredCurrency + ' currency.';
            }
            Decimal expectedUsd = (requiredCurrency == 'HKD' ? inputValue / rate : inputValue).setScale(2);
            if ((storedUsd - expectedUsd).abs() > 0.005) {
                return productName + ' no longer reconciles to its reviewed ' + requiredCurrency + ' supplier cost.';
            }
        }
        return null;
    }

    private static String displayProductName(String value) {
        String normalized = normalizeProductName(value);
        return normalized == HongKongBasicCallingBundleService.LEGACY_PORT_CLEARANCE_FEE
            ? HongKongBasicCallingBundleService.PORT_CLEARANCE_EXTENSION
            : (String.isBlank(value) ? 'Supplier charge' : value);
    }

    private static String hongKongBundleProblem(Id stemId, Id supplierId, Boolean supplierSide) {
        List<STEM__c> stems = [
            SELECT Id, Port__r.Name, Port__r.Country__c
            FROM STEM__c WHERE Id = :stemId LIMIT 1
        ];
        if (stems.isEmpty() || !isHongKongPort(stems[0])) return null;
        List<STEM_Extra_Cost__c> rows = [
            SELECT Id, Product2Id__r.Name, Fixed__c, Quantity__c, Unit_Cost__c, Unit_Price__c,
                Lumpsum_Cost__c, Lumpsum_Price__c, Supplier_Cost_Input_Currency__c,
                Supplier_Cost_Input_Value__c, Supplier_Cost_USD_HKD_Rate__c,
                Port_Clearance_Rate_HKD__c, Port_Clearance_Calculation_Version__c
            FROM STEM_Extra_Cost__c
            WHERE STEM__c = :stemId AND Supplier__c = :supplierId
                AND Cancelled__c = false
        ];
        Boolean hasBasicCallingCost = false;
        for (STEM_Extra_Cost__c row : rows) {
            if (normalizeProductName(row.Product2Id__r?.Name) == HongKongBasicCallingBundleService.BASIC_CALLING_COST) {
                hasBasicCallingCost = true;
                break;
            }
        }
        if (!hasBasicCallingCost) return null;
        Account supplier;
        if (supplierSide) {
            supplier = [
                SELECT Id, Is_Agent__c, Agency_Fee_USD__c, Agency_Fee_Currency__c
                FROM Account WHERE Id = :supplierId LIMIT 1
            ];
        }
        for (STEM_Extra_Cost__c row : rows) {
            String productName = normalizeProductName(row.Product2Id__r?.Name);
            if (productName == HongKongBasicCallingBundleService.AGENCY_FEE) {
                if (supplierSide) {
                    String nativeCurrency = String.isBlank(supplier.Agency_Fee_Currency__c) ? 'USD' : supplier.Agency_Fee_Currency__c;
                    Decimal nativeAmount = supplier.Agency_Fee_USD__c;
                    if (nativeAmount == null || nativeAmount <= 0 || (nativeCurrency != 'USD' && nativeCurrency != 'HKD')
                        || row.Supplier_Cost_Input_Currency__c != nativeCurrency
                        || row.Supplier_Cost_Input_Value__c != nativeAmount
                        || row.Supplier_Cost_USD_HKD_Rate__c == null || row.Supplier_Cost_USD_HKD_Rate__c <= 0) {
                        return 'Set the Agreed Agency Fee and Currency on the supplier Account before approving Agency Fee.';
                    }
                    Decimal expectedUsd = nativeCurrency == 'HKD'
                        ? (nativeAmount / row.Supplier_Cost_USD_HKD_Rate__c).setScale(2)
                        : nativeAmount.setScale(2);
                    if (row.Lumpsum_Cost__c == null || (row.Lumpsum_Cost__c - expectedUsd).abs() > 0.005) {
                        return 'Agency Fee no longer matches the supplier Account’s Agreed Agency Fee and Currency.';
                    }
                }
                if (!supplierSide && row.Lumpsum_Price__c != null && row.Lumpsum_Price__c.abs() > 0.005) {
                    return 'Agency Fee is included in Basic Calling Cost and must remain USD 0 on the Buyer Leg.';
                }
            } else if (productName == HongKongBasicCallingBundleService.LIGHT_DUES) {
                if (!supplierSide && row.Lumpsum_Price__c != null && row.Lumpsum_Price__c.abs() > 0.005) {
                    return 'Light Dues are included in Basic Calling Cost and must remain USD 0 on the Buyer Leg.';
                }
            } else if (productName == HongKongBasicCallingBundleService.PORT_CLEARANCE_EXTENSION
                || productName == HongKongBasicCallingBundleService.LEGACY_PORT_CLEARANCE_FEE) {
                if (row.Quantity__c == null || row.Quantity__c < 1 || row.Quantity__c != row.Quantity__c.setScale(0)) {
                    return 'Enter the whole-number Port Clearance Extension count reported by the supplier.';
                }
                String requiredCurrency = supplierSide && supplier.Is_Agent__c == true
                    ? supplier.Agency_Fee_Currency__c
                    : 'HKD';
                Decimal supplierHkd = row.Quantity__c * HongKongBasicCallingBundleService.PORT_CLEARANCE_RATE_HKD;
                Decimal supplierTotalUsd = row.Supplier_Cost_USD_HKD_Rate__c != null
                    && row.Supplier_Cost_USD_HKD_Rate__c > 0
                    ? (supplierHkd / row.Supplier_Cost_USD_HKD_Rate__c).setScale(2)
                    : null;
                Decimal expectedNativeTotal = requiredCurrency == 'USD' ? supplierTotalUsd : supplierHkd;
                if (supplierSide && (row.Port_Clearance_Rate_HKD__c != HongKongBasicCallingBundleService.PORT_CLEARANCE_RATE_HKD
                    || row.Port_Clearance_Calculation_Version__c != HongKongBasicCallingBundleService.PORT_CLEARANCE_VERSION
                    || row.Supplier_Cost_Input_Currency__c != requiredCurrency
                    || row.Supplier_Cost_Input_Value__c != expectedNativeTotal
                    || row.Supplier_Cost_USD_HKD_Rate__c == null || row.Supplier_Cost_USD_HKD_Rate__c <= 0
                    || row.Fixed__c != true || row.Lumpsum_Cost__c == null
                    || (row.Lumpsum_Cost__c - supplierTotalUsd).abs() > 0.005)) {
                    return 'Confirm the supplier-reported Port Clearance Extension application count before approval.';
                }
                if (!supplierSide) {
                    if (row.Supplier_Cost_USD_HKD_Rate__c == null || row.Supplier_Cost_USD_HKD_Rate__c <= 0) {
                        return 'The Port Clearance Extension buyer pass-through rate is unavailable.';
                    }
                    Decimal buyerHkd = (row.Quantity__c - 1) * HongKongBasicCallingBundleService.PORT_CLEARANCE_RATE_HKD;
                    Decimal buyerTotalUsd = (buyerHkd / row.Supplier_Cost_USD_HKD_Rate__c).setScale(2);
                    Decimal buyerFixedCharge = row.Lumpsum_Price__c == null ? 0 : row.Lumpsum_Price__c;
                    if (row.Fixed__c != true || (buyerFixedCharge - buyerTotalUsd).abs() > 0.005) {
                        return row.Quantity__c == 1
                            ? 'The first port clearance is included in Basic Calling Cost and must remain USD 0.'
                            : 'Port Clearance Extensions must use the reviewed zero-margin buyer pass-through.';
                    }
                }
            }
        }
        return null;
    }

    private static String hongKongAnchorageProblem(Id stemId, Id supplierId, Boolean supplierSide) {
        List<STEM__c> stems = [
            SELECT Id, Port__r.Name, Port__r.Country__c
            FROM STEM__c WHERE Id = :stemId LIMIT 1
        ];
        if (stems.isEmpty() || !isHongKongPort(stems[0])) return null;
        for (STEM_Extra_Cost__c row : [
            SELECT Id, Product2Id__r.Name, Unit_Price__c, Lumpsum_Price__c,
                Anchorage_Dues_Allocation_HKD__c, Anchorage_NRT_Snapshot__c,
                Anchorage_USD_HKD_Rate__c, Anchorage_Calculation_Version__c,
                Anchorage_Buyer_Default_USD__c, Anchorage_Buyer_Rate_USD__c,
                Anchorage_Buyer_Calc_Version__c
            FROM STEM_Extra_Cost__c
            WHERE STEM__c = :stemId AND Supplier__c = :supplierId AND Cancelled__c = false
        ]) {
            String productName = normalizeProductName(row.Product2Id__r?.Name);
            if (productName != 'ANCHORAGE DUE' && productName != 'ANCHORAGE DUES') continue;
            if (supplierSide) {
                if (row.Anchorage_Calculation_Version__c == null
                    || row.Anchorage_Dues_Allocation_HKD__c == null
                    || row.Anchorage_Dues_Allocation_HKD__c < 0
                    || row.Anchorage_NRT_Snapshot__c == null || row.Anchorage_NRT_Snapshot__c <= 0
                    || row.Anchorage_USD_HKD_Rate__c == null || row.Anchorage_USD_HKD_Rate__c <= 0) {
                    return 'Save complete Hong Kong Anchorage Dues evidence before approving supplier costs.';
                }
            } else {
                Decimal buyerPrice = row.Lumpsum_Price__c != null ? row.Lumpsum_Price__c : row.Unit_Price__c;
                if (row.Anchorage_Buyer_Default_USD__c == null || row.Anchorage_Buyer_Default_USD__c < 0
                    || row.Anchorage_Buyer_Rate_USD__c == null
                    || (row.Anchorage_Buyer_Rate_USD__c - ANCHORAGE_BUYER_RATE_USD).abs() > 0.0000005
                    || row.Anchorage_Buyer_Calc_Version__c != ANCHORAGE_BUYER_CALCULATION_VERSION
                    || buyerPrice == null || buyerPrice < 0) {
                    return 'Save the USD 0.002 per NRT-hour Anchorage Dues buyer calculation before approving buyer charges.';
                }
            }
        }
        return null;
    }

    private static Boolean isHongKongPort(STEM__c stem) {
        String name = normalizeProductName(stem?.Port__r?.Name);
        String country = normalizeProductName(stem?.Port__r?.Country__c);
        return name == 'HONG KONG' || country == 'HONG KONG' || country == 'HK';
    }

    private static String normalizeProductName(String value) {
        return String.isBlank(value) ? '' : value.trim().replaceAll('\\s+', ' ').toUpperCase();
    }

    public static void assertBuyerConfirmationWriteAllowed(List<STEM__c> newRecords, Map<Id, STEM__c> oldMap) {
        if (newRecords == null || oldMap == null) return;
        Set<Id> confirmingIds = new Set<Id>();
        for (STEM__c stem : newRecords) {
            STEM__c oldStem = oldMap.get(stem.Id);
            if (oldStem != null && oldStem.Variable_Charges_Confirmed__c != true && stem.Variable_Charges_Confirmed__c == true) confirmingIds.add(stem.Id);
        }
        Map<Id, Date> productDeliveryDates = productBearingStemBdnDates(confirmingIds);
        for (STEM__c stem : newRecords) {
            STEM__c oldStem = oldMap.get(stem.Id);
            if (oldStem == null || oldStem.Variable_Charges_Confirmed__c == true || stem.Variable_Charges_Confirmed__c != true) continue;
            Actionability actionability = calculateActionability(stem, productDeliveryDates.containsKey(stem.Id), productDeliveryDates.get(stem.Id));
            if (actionability.ready != true) {
                stem.addError(actionabilityReason(actionability));
                continue;
            }
            for (Id supplierId : requiredSupplierIds(stem.Id)) {
                Readiness readiness = evaluateBuyerSupplier(stem.Id, supplierId);
                if (readiness.ready != true) {
                    stem.addError(readiness.reason);
                    break;
                }
            }
        }
    }

    private static List<String> withBdnDeliveryDate(List<String> fields) {
        List<String> selected = fields.clone();
        selected.add('BDN_Delivery_Date__c');
        return selected;
    }

    private static void addProductDeliveryFingerprint(List<String> parts, List<SObject> activeLines, Date stemDeliveryDate) {
        for (SObject row : activeLines) {
            String id = String.valueOf(row.get('Id'));
            parts.add('P|' + id);
            Object bdnDate = row.get('BDN_Delivery_Date__c');
            if (stemDeliveryDate == null && bdnDate != null) parts.add('BDN|' + id + '|' + String.valueOf(bdnDate));
        }
    }

    public static String supplierFingerprint(Id stemId, Id supplierId) {
        List<String> parts = new List<String>();
        Map<String, Object> binds = new Map<String, Object>{'stemId' => stemId, 'supplierId' => supplierId};
        SObject stem = fingerprintRows(STEM__c.SObjectType, new List<String>{
            'Id','CreatedDate','Delivery_Date__c','ETA_Start_Date__c','ETA_End_Date__c',
            'ETB_Start_Date__c','ETB_End_Date__c','ETCD_Start_Date__c','ETCD_End_Date__c',
            'ETD_Start_Date__c','ETD_End_Date__c','CurrencyIsoCode'
        }, 'WHERE Id = :stemId LIMIT 1', binds)[0];
        parts.add('S|' + JSON.serialize(stem));
        List<String> lineFields = new List<String>{
            'Id','Original_Supplier__c','Cancelled__c','Product__c','Payment_Term__c','Quantity__c',
            'Quantity_Delivered_Per_BDN__c','Quantity_Max__c','Unit_of_Measure__c',
            'Unit_Buy_At__c','Total_Cost__c','Commission_Cost__c','CurrencyIsoCode'
        };
        List<SObject> lineRows = fingerprintRows(STEM_Line_Item__c.SObjectType, withBdnDeliveryDate(lineFields),
            'WHERE STEM__c = :stemId AND Cancelled__c = false ORDER BY Id', binds);
        addProductDeliveryFingerprint(parts, lineRows, (Date)stem.get('Delivery_Date__c'));
        for (SObject row : fingerprintRows(Account.SObjectType,
            new List<String>{'Id','Is_Agent__c','Is_Variable__c','Supplier_Payment_Term__c','Agency_Fee_USD__c','Agency_Fee_Currency__c'},
            'WHERE Id = :supplierId', binds)) {
            parts.add('A|' + JSON.serialize(row));
        }
        for (SObject row : lineRows) if (row.get('Original_Supplier__c') == supplierId)
            parts.add('L|' + serializeProjection(row, lineFields));
        List<String> baseExtraFields = new List<String>{
            'Id','Supplier__c','Cancelled__c','Product2Id__c','Description__c','Payment_Term__c',
            'STEM_Line_Item__c','Quantity__c','Quantity_Delivered_Per_BDN__c','Quantity_Range_Max__c',
            'Unit_of_Measure__c','Unit_Cost__c','Lumpsum_Cost__c','Line_Total_Buy__c',
            'Supplier_Invoice__c','CurrencyIsoCode','Hong_Kong_Bundle_Key__c',
            'Hong_Kong_Bundle_Managed__c','Hong_Kong_Bundle_Sequence__c','Hong_Kong_Bundle_Source__c',
            'Port_Clearance_Rate_HKD__c','Port_Clearance_Calculation_Version__c'
        };
        List<SObject> extraRows = fingerprintRows(STEM_Extra_Cost__c.SObjectType, new List<String>{
            'Id','Supplier__c','Cancelled__c','Product2Id__c','Description__c','Payment_Term__c',
            'STEM_Line_Item__c','Quantity__c','Quantity_Delivered_Per_BDN__c','Quantity_Range_Max__c',
            'Unit_of_Measure__c','Unit_Cost__c','Lumpsum_Cost__c','Line_Total_Buy__c',
            'Supplier_Invoice__c','CurrencyIsoCode','Supplier_Cost_Input_Currency__c',
            'Supplier_Cost_Input_Value__c','Supplier_Cost_USD_HKD_Rate__c','Supplier_Cost_FX_Settings_Revision__c',
            'Anchorage_Arrival__c','Anchorage_Departure__c','Anchorage_Location__c',
            'Anchorage_Dues_Allocation_HKD__c','Anchorage_NRT_Snapshot__c','Anchorage_USD_HKD_Rate__c',
            'Anchorage_FX_Settings_Revision__c','Anchorage_Calculation_Version__c',
            'Anchorage_Buyer_Default_USD__c','Anchorage_Buyer_Rate_USD__c','Anchorage_Buyer_Calc_Version__c',
            'Light_Dues_Entry_Date__c','Light_Dues_Category__c','Light_Dues_NRT_Snapshot__c',
            'Light_Dues_Rate_HKD__c','Light_Dues_Amount_HKD__c','Light_Dues_USD_HKD_Rate__c',
            'Light_Dues_FX_Settings_Revision__c','Light_Dues_Calculation_Version__c',
            'Hong_Kong_Bundle_Key__c','Hong_Kong_Bundle_Managed__c','Hong_Kong_Bundle_Sequence__c',
            'Hong_Kong_Bundle_Source__c','Port_Clearance_Rate_HKD__c','Port_Clearance_Calculation_Version__c'
        }, 'WHERE STEM__c = :stemId AND Supplier__c = :supplierId AND Cancelled__c = false ORDER BY Id', binds);
        for (SObject row : extraRows) parts.add('E|' + serializeProjection(row, baseExtraFields));
        addReviewedEvidenceFingerprintParts(parts, stemId, extraRows, true);
        appendFxFingerprintParts(parts,lineRows,extraRows,supplierId,'Buy');
        Blob digest = Crypto.generateDigest('SHA-256', Blob.valueOf(String.join(parts, '\n')));
        return EncodingUtil.convertToHex(digest).toLowerCase();
    }

    public static String buyerChargeFingerprint(Id stemId, Id supplierId) {
        return buyerChargeFingerprintForVersion(stemId, supplierId, BUYER_FINGERPRINT_API_VERSION);
    }

    public static String matchingBuyerChargeFingerprint(Id stemId, Id supplierId, String expectedFingerprint) {
        if (String.isBlank(expectedFingerprint)) return null;
        Map<Integer, String> legacyHeaders = new Map<Integer, String>();
        List<String> parts = buyerChargeFingerprintParts(stemId, supplierId, legacyHeaders);
        String canonical = buyerChargeDigest(parts, BUYER_FINGERPRINT_API_VERSION);
        if (expectedFingerprint == canonical || matchesLegacyBuyerDigest(parts, expectedFingerprint)) return canonical;

        // Some older callers injected RecordTypeId into the serialized header.
        // Replay those exact headers using current values without changing approved inputs.
        applyLegacyBuyerHeaders(parts, legacyHeaders);
        return expectedFingerprint == buyerChargeDigest(parts, BUYER_FINGERPRINT_API_VERSION)
            || matchesLegacyBuyerDigest(parts, expectedFingerprint) ? canonical : null;
    }

    private static Boolean matchesLegacyBuyerDigest(List<String> parts, String expectedFingerprint) {
        return expectedFingerprint == buyerChargeDigest(parts, LEGACY_BUYER_FINGERPRINT_API_VERSION)
            || expectedFingerprint == buyerChargeDigest(parts, BUYER_FINGERPRINT_API_VERSION, true)
            || expectedFingerprint == buyerChargeDigest(parts, LEGACY_BUYER_FINGERPRINT_API_VERSION, true);
    }

    @TestVisible private static String legacyBuyerCreatedDateFingerprint(Id stemId, Id supplierId,
        String version, Boolean includeRecordType) {
        Map<Integer, String> headers = includeRecordType ? new Map<Integer, String>() : null;
        List<String> parts = buyerChargeFingerprintParts(stemId, supplierId, headers);
        if (headers != null) applyLegacyBuyerHeaders(parts, headers);
        return buyerChargeDigest(parts, version, true);
    }

    @TestVisible private static String buyerChargeFingerprintForVersion(Id stemId, Id supplierId, String version) {
        return buyerChargeDigest(buyerChargeFingerprintParts(stemId, supplierId, null), version);
    }

    @TestVisible private static String buyerChargeFingerprintWithLegacyRecordType(Id stemId, Id supplierId, String version) {
        Map<Integer, String> headers = new Map<Integer, String>();
        List<String> parts = buyerChargeFingerprintParts(stemId, supplierId, headers);
        applyLegacyBuyerHeaders(parts, headers);
        return buyerChargeDigest(parts, version);
    }

    private static void applyLegacyBuyerHeaders(List<String> parts, Map<Integer, String> headers) {
        for (Integer index : headers.keySet()) parts[index] = headers.get(index);
    }

    private static String buyerChargeDigest(List<String> parts, String version) {
        return buyerChargeDigest(parts, version, false);
    }

    private static String buyerChargeDigest(List<String> parts, String version, Boolean legacyCreatedDate) {
        List<String> normalized = new List<String>();
        for (String part : parts) {
            if (part.startsWith('S|{"attributes":') || part.startsWith('A|{"attributes":')) {
                // Only the platform-generated header link varies with the org API version.
                part = part.replaceFirst(',"url":"/services/data/v[0-9]+\\.[0-9]+/sobjects/',
                    ',"url":"/services/data/v' + version + '/sobjects/');
            }
            if (legacyCreatedDate && part.startsWith('S|')) {
                // The original SObject serializer used +0000 for the same UTC instant.
                part = part.replaceFirst('("CreatedDate":"[0-9T:.\\-]+)Z"', '$1+0000"');
            }
            normalized.add(part);
        }
        Blob digest = Crypto.generateDigest('SHA-256', Blob.valueOf(String.join(normalized, '\n')));
        return EncodingUtil.convertToHex(digest).toLowerCase();
    }

    private static SObject addBuyerFingerprintHeader(List<String> parts, Map<Integer, String> legacyHeaders,
        String prefix, Schema.SObjectType objectType, List<String> fields, String whereClause, Map<String, Object> binds) {
        List<String> selected = fields.clone();
        if (legacyHeaders != null) selected.add('RecordTypeId');
        SObject header;
        for (SObject row : fingerprintRows(objectType, selected, whereClause, binds)) {
            header = row;
            if (legacyHeaders != null) legacyHeaders.put(parts.size(), prefix + serializeProjection(row, selected));
            parts.add(prefix + serializeProjection(row, fields));
        }
        return header;
    }

    private static List<String> buyerChargeFingerprintParts(Id stemId, Id supplierId, Map<Integer, String> legacyHeaders) {
        List<String> parts = new List<String>();
        Map<String, Object> binds = new Map<String, Object>{'stemId' => stemId, 'supplierId' => supplierId};
        SObject stem = addBuyerFingerprintHeader(parts, legacyHeaders, 'S|', STEM__c.SObjectType, new List<String>{
            'Id','CreatedDate','Delivery_Date__c','ETA_Start_Date__c','ETA_End_Date__c',
            'ETB_Start_Date__c','ETB_End_Date__c','ETCD_Start_Date__c','ETCD_End_Date__c',
            'ETD_Start_Date__c','ETD_End_Date__c','CurrencyIsoCode'
        }, 'WHERE Id = :stemId LIMIT 1', binds);
        List<String> lineFields = new List<String>{
            'Id','Original_Supplier__c','Cancelled__c','Product__c','Quantity__c',
            'Quantity_Delivered_Per_BDN__c','Quantity_Max__c','Unit_of_Measure__c',
            'Unit_Sell_At__c','Total_Price__c','CurrencyIsoCode'
        };
        List<SObject> lineRows = fingerprintRows(STEM_Line_Item__c.SObjectType, withBdnDeliveryDate(lineFields),
            'WHERE STEM__c = :stemId AND Cancelled__c = false ORDER BY Id', binds);
        addProductDeliveryFingerprint(parts, lineRows, (Date)stem?.get('Delivery_Date__c'));
        addBuyerFingerprintHeader(parts, legacyHeaders, 'A|', Account.SObjectType,
            new List<String>{'Id','Is_Agent__c','Is_Variable__c'}, 'WHERE Id = :supplierId', binds);
        for (SObject row : lineRows) if (row.get('Original_Supplier__c') == supplierId)
            parts.add('L|' + serializeProjection(row, lineFields));
        List<String> baseExtraFields = new List<String>{
            'Id','Supplier__c','Cancelled__c','Product2Id__c','Description__c','STEM_Line_Item__c',
            'Quantity__c','Quantity_Delivered_Per_BDN__c','Quantity_Range_Max__c','Unit_of_Measure__c',
            'Unit_Price__c','Lumpsum_Price__c','Line_Total__c','CurrencyIsoCode',
            'Hong_Kong_Bundle_Key__c','Hong_Kong_Bundle_Managed__c','Hong_Kong_Bundle_Sequence__c',
            'Hong_Kong_Bundle_Source__c','Port_Clearance_Rate_HKD__c','Port_Clearance_Calculation_Version__c'
        };
        List<SObject> extraRows = fingerprintRows(STEM_Extra_Cost__c.SObjectType, new List<String>{
            'Id','Supplier__c','Cancelled__c','Product2Id__c','Description__c','STEM_Line_Item__c',
            'Quantity__c','Quantity_Delivered_Per_BDN__c','Quantity_Range_Max__c','Unit_of_Measure__c',
            'Unit_Price__c','Lumpsum_Price__c','Line_Total__c','CurrencyIsoCode',
            'Anchorage_Arrival__c','Anchorage_Departure__c','Anchorage_Location__c',
            'Anchorage_Dues_Allocation_HKD__c','Anchorage_NRT_Snapshot__c','Anchorage_USD_HKD_Rate__c',
            'Anchorage_FX_Settings_Revision__c','Anchorage_Calculation_Version__c',
            'Anchorage_Buyer_Default_USD__c','Anchorage_Buyer_Rate_USD__c','Anchorage_Buyer_Calc_Version__c',
            'Light_Dues_Entry_Date__c','Light_Dues_Category__c','Light_Dues_NRT_Snapshot__c',
            'Light_Dues_Rate_HKD__c','Light_Dues_Amount_HKD__c','Light_Dues_USD_HKD_Rate__c',
            'Light_Dues_FX_Settings_Revision__c','Light_Dues_Calculation_Version__c',
            'Hong_Kong_Bundle_Key__c','Hong_Kong_Bundle_Managed__c','Hong_Kong_Bundle_Sequence__c',
            'Hong_Kong_Bundle_Source__c','Port_Clearance_Rate_HKD__c','Port_Clearance_Calculation_Version__c'
        }, 'WHERE STEM__c = :stemId AND Supplier__c = :supplierId AND Cancelled__c = false ORDER BY Id', binds);
        for (SObject row : extraRows) parts.add('E|' + serializeProjection(row, baseExtraFields));
        addReviewedEvidenceFingerprintParts(parts, stemId, extraRows, false);
        appendFxFingerprintParts(parts,lineRows,extraRows,supplierId,'Sell');
        return parts;
    }

    private static List<String> tradeFxFields(String direction) {
        List<String> fields=new List<String>();
        for(String suffix:new List<String>{'Currency__c','HKD_Unit_Price__c','HKD_Minimum__c','HKD_Lumpsum__c','USD_Unit_Price_Precise__c','FX_Rate__c','FX_Revision__c','FX_Confirmed_At__c','FX_Side__c'}) fields.add(direction+'_'+suffix);
        return fields;
    }
    @TestVisible private static Boolean tradeFxChanged(SObject current,SObject previous,String direction) {
        return changed(current,previous,tradeFxFields(direction));
    }
    @TestVisible private static void appendFxFingerprintParts(List<String> parts,List<SObject> lines,List<SObject> extras,Id supplierId,String direction) {
        List<SObject> rows=new List<SObject>();
        for(SObject line:lines) if(line.get('Original_Supplier__c')==supplierId) rows.add(line);
        rows.addAll(extras);
        for(SObject row:rows) {
            Map<String,Object> values=row.getPopulatedFieldsAsMap();
            if(values.get(direction+'_Currency__c')!='HKD' && values.get(direction+'_USD_Unit_Price_Precise__c')==null) continue;
            parts.add('FX|'+direction+'|'+String.valueOf(row.Id)+'|'+serializeProjection(row,tradeFxFields(direction)));
        }
    }

    private static List<SObject> fingerprintRows(
        Schema.SObjectType objectType,
        List<String> requestedFields,
        String whereClause,
        Map<String, Object> binds
    ) {
        Map<String, Schema.SObjectField> available = objectType.getDescribe().fields.getMap();
        List<String> selected = new List<String>();
        for (String field : requestedFields) if (available.containsKey(field)) selected.add(field);
        if(objectType==STEM_Line_Item__c.SObjectType || objectType==STEM_Extra_Cost__c.SObjectType)
            for(String direction:new List<String>{'Buy','Sell'}) for(String field:tradeFxFields(direction))
                if(available.containsKey(field) && !selected.contains(field)) selected.add(field);
        if (selected.isEmpty() || selected[0] != 'Id') throw messageException('Variable Charges fingerprint schema is unavailable.');
        String soql = 'SELECT ' + String.join(selected, ',') + ' FROM '
            + objectType.getDescribe().getName() + ' ' + whereClause;
        return Database.queryWithBinds(soql, binds, AccessLevel.SYSTEM_MODE);
    }

    private static String serializeProjection(SObject source, List<String> fieldNames) {
        String typeName = source.getSObjectType().getDescribe().getName();
        Map<String, Schema.SObjectField> available = source.getSObjectType().getDescribe().fields.getMap();
        String sourceId = String.valueOf(source.get('Id'));
        String serialized = '{"attributes":{"type":' + JSON.serialize(typeName)
            + ',"url":' + JSON.serialize('/services/data/v67.0/sobjects/' + typeName + '/' + sourceId) + '}';
        for (String fieldName : fieldNames) {
            if (!available.containsKey(fieldName)) continue;
            Object value = source.get(fieldName);
            if (value != null) serialized += ',' + JSON.serialize(fieldName) + ':' + JSON.serialize(value);
        }
        return serialized + '}';
    }

    private static void addReviewedEvidenceFingerprintParts(
        List<String> parts,
        Id stemId,
        List<SObject> extraRows,
        Boolean includeSupplierInput
    ) {
        Boolean hasStatutoryEvidence = false;
        for (SObject row : extraRows) if (row.get('Anchorage_Calculation_Version__c') != null || row.get('Light_Dues_Calculation_Version__c') != null) {
            hasStatutoryEvidence = true;
            break;
        }
        if (hasStatutoryEvidence) {
            List<STEM__c> stems = [SELECT Id, Vessel__r.NRT__c FROM STEM__c WHERE Id = :stemId LIMIT 1];
            parts.add('NRT|' + String.valueOf(stems.isEmpty() ? null : stems[0].Vessel__r?.NRT__c));
        }
        List<String> anchorageFields = new List<String>{
            'Id','Anchorage_Arrival__c','Anchorage_Departure__c','Anchorage_Location__c',
            'Anchorage_Dues_Allocation_HKD__c','Anchorage_NRT_Snapshot__c','Anchorage_USD_HKD_Rate__c',
            'Anchorage_FX_Settings_Revision__c','Anchorage_Calculation_Version__c',
            'Anchorage_Buyer_Default_USD__c','Anchorage_Buyer_Rate_USD__c','Anchorage_Buyer_Calc_Version__c'
        };
        List<String> supplierInputFields = new List<String>{
            'Id','Supplier_Cost_Input_Currency__c','Supplier_Cost_Input_Value__c',
            'Supplier_Cost_USD_HKD_Rate__c','Supplier_Cost_FX_Settings_Revision__c'
        };
        List<String> lightDuesFields = new List<String>{
            'Id','Light_Dues_Entry_Date__c','Light_Dues_Category__c','Light_Dues_NRT_Snapshot__c',
            'Light_Dues_Rate_HKD__c','Light_Dues_Amount_HKD__c','Light_Dues_USD_HKD_Rate__c',
            'Light_Dues_FX_Settings_Revision__c','Light_Dues_Calculation_Version__c'
        };
        for (SObject row : extraRows) {
            if (row.get('Anchorage_Calculation_Version__c') != null) {
                parts.add('H|' + serializeProjection(row, anchorageFields));
            }
        }
        if (includeSupplierInput) for (SObject row : extraRows) {
            if (row.get('Supplier_Cost_USD_HKD_Rate__c') != null) {
                parts.add('C|' + serializeProjection(row, supplierInputFields));
            }
        }
        for (SObject row : extraRows) {
            if (row.get('Light_Dues_Calculation_Version__c') != null) {
                parts.add('D|' + serializeProjection(row, lightDuesFields));
            }
        }
    }

    public static Set<Id> requiredSupplierIds(Id stemId) {
        Set<Id> exact = exactSupplierIds(stemId);
        if (exact.isEmpty()) return new Set<Id>();
        Set<Id> required = new Set<Id>();
        for (Account account : [SELECT Id, Is_Agent__c, Is_Variable__c, Inactive_Suspended__c FROM Account WHERE Id IN :exact]) {
            if (account.Inactive_Suspended__c != true && isVariableChargeAccount(account)) required.add(account.Id);
        }
        for (STEM_Variable_Charge_Supplier__c stage : [
            SELECT Supplier__c, Manual_Review_Required__c
            FROM STEM_Variable_Charge_Supplier__c WHERE STEM__c = :stemId AND Supplier__c IN :exact
        ]) if (stage.Manual_Review_Required__c == true) required.add(stage.Supplier__c);
        return required;
    }

    public static Set<Id> exactSupplierIds(Id stemId) {
        Set<Id> ids = new Set<Id>();
        for (STEM_Line_Item__c row : [SELECT Original_Supplier__c FROM STEM_Line_Item__c WHERE STEM__c = :stemId AND Original_Supplier__c != null AND Cancelled__c = false]) ids.add(row.Original_Supplier__c);
        for (STEM_Extra_Cost__c row : [SELECT Supplier__c FROM STEM_Extra_Cost__c WHERE STEM__c = :stemId AND Supplier__c != null AND Cancelled__c = false]) ids.add(row.Supplier__c);
        return ids;
    }

    public static void invalidateForLineItemChanges(List<STEM_Line_Item__c> newRecords, Map<Id, STEM_Line_Item__c> oldMap) {
        Set<String> costPairs = new Set<String>();
        Set<String> buyerPairs = new Set<String>();
        Set<String> sharedPairs = new Set<String>();
        Set<Id> productMembershipStems = new Set<Id>();
        Set<Id> bdnDateChangedStems = new Set<Id>();
        if (newRecords != null) for (STEM_Line_Item__c row : newRecords) {
            STEM_Line_Item__c oldRow = oldMap == null ? null : oldMap.get(row.Id);
            addProductMembershipChanges(productMembershipStems, row, oldRow);
            if (oldRow != null && row.Cancelled__c != true && row.STEM__c != null
                && changed(row, oldRow, new List<String>{'BDN_Delivery_Date__c'})) bdnDateChangedStems.add(row.STEM__c);
            if (oldRow == null || changed(row, oldRow, new List<String>{'STEM__c','Original_Supplier__c','Cancelled__c','Product__c','Quantity__c','Quantity_Delivered_Per_BDN__c','Quantity_Max__c','Unit_of_Measure__c','CurrencyIsoCode'}))
                addChangedPairs(sharedPairs, row, oldRow, 'Original_Supplier__c');
            if (oldRow != null && (changed(row, oldRow, new List<String>{'Payment_Term__c','Unit_Buy_At__c','Total_Cost__c','Commission_Cost__c'}) || tradeFxChanged(row,oldRow,'Buy')))
                addChangedPairs(costPairs, row, oldRow, 'Original_Supplier__c');
            if (oldRow != null && (changed(row, oldRow, new List<String>{'Unit_Sell_At__c','Total_Price__c'}) || tradeFxChanged(row,oldRow,'Sell')))
                addChangedPairs(buyerPairs, row, oldRow, 'Original_Supplier__c');
        }
        if (newRecords == null && oldMap != null) for (STEM_Line_Item__c row : oldMap.values()) {
            addPair(sharedPairs, row.STEM__c, row.Original_Supplier__c);
            addProductMembershipChanges(productMembershipStems, null, row);
        }
        bdnDateChangedStems.removeAll(productMembershipStems);
        if (!bdnDateChangedStems.isEmpty()) {
            for (STEM__c stem : [
                SELECT Id FROM STEM__c WHERE Id IN :bdnDateChangedStems AND Delivery_Date__c = null WITH SYSTEM_MODE
            ]) productMembershipStems.add(stem.Id);
        }
        costPairs.removeAll(sharedPairs);
        buyerPairs.removeAll(sharedPairs);
        invalidateChargeRowChanges(sharedPairs, costPairs, buyerPairs, productMembershipStems);
    }

    public static void invalidateManagedBundlePairs(Set<String> pairs) {
        invalidatePairSides(pairs, true, true);
    }

    public static void invalidateForExtraCostChanges(List<STEM_Extra_Cost__c> newRecords, Map<Id, STEM_Extra_Cost__c> oldMap) {
        Set<String> costPairs = new Set<String>();
        Set<String> buyerPairs = new Set<String>();
        Set<String> sharedPairs = new Set<String>();
        if (newRecords != null) for (STEM_Extra_Cost__c row : newRecords) {
            STEM_Extra_Cost__c oldRow = oldMap == null ? null : oldMap.get(row.Id);
            if (oldRow == null || changed(row, oldRow, new List<String>{'STEM__c','Supplier__c','Cancelled__c','Product2Id__c','Description__c','STEM_Line_Item__c','Quantity__c','Quantity_Delivered_Per_BDN__c','Quantity_Range_Max__c','Unit_of_Measure__c','CurrencyIsoCode','Supplier_Cost_Input_Currency__c','Supplier_Cost_Input_Value__c','Supplier_Cost_USD_HKD_Rate__c','Supplier_Cost_FX_Settings_Revision__c','Anchorage_Arrival__c','Anchorage_Departure__c','Anchorage_Location__c','Anchorage_Dues_Allocation_HKD__c','Anchorage_NRT_Snapshot__c','Anchorage_USD_HKD_Rate__c','Anchorage_FX_Settings_Revision__c','Anchorage_Calculation_Version__c','Anchorage_Buyer_Default_USD__c','Anchorage_Buyer_Rate_USD__c','Anchorage_Buyer_Calc_Version__c','Light_Dues_Entry_Date__c','Light_Dues_Category__c','Light_Dues_NRT_Snapshot__c','Light_Dues_Rate_HKD__c','Light_Dues_Amount_HKD__c','Light_Dues_USD_HKD_Rate__c','Light_Dues_FX_Settings_Revision__c','Light_Dues_Calculation_Version__c','Hong_Kong_Bundle_Key__c','Hong_Kong_Bundle_Managed__c','Hong_Kong_Bundle_Sequence__c','Hong_Kong_Bundle_Source__c','Port_Clearance_Rate_HKD__c','Port_Clearance_Calculation_Version__c'}))
                addChangedPairs(sharedPairs, row, oldRow, 'Supplier__c');
            if (oldRow != null && (changed(row, oldRow, new List<String>{'Payment_Term__c','Unit_Cost__c','Lumpsum_Cost__c','Line_Total_Buy__c','Supplier_Invoice__c'}) || tradeFxChanged(row,oldRow,'Buy')))
                addChangedPairs(costPairs, row, oldRow, 'Supplier__c');
            if (oldRow != null && (changed(row, oldRow, new List<String>{'Unit_Price__c','Lumpsum_Price__c','Line_Total__c'}) || tradeFxChanged(row,oldRow,'Sell')))
                addChangedPairs(buyerPairs, row, oldRow, 'Supplier__c');
        }
        if (newRecords == null && oldMap != null) for (STEM_Extra_Cost__c row : oldMap.values()) addPair(sharedPairs, row.STEM__c, row.Supplier__c);
        costPairs.removeAll(sharedPairs);
        buyerPairs.removeAll(sharedPairs);
        invalidateChargeRowChanges(sharedPairs, costPairs, buyerPairs, new Set<Id>());
    }

    public static void invalidateForVesselChanges(Map<Id, Vessel__c> newMap, Map<Id, Vessel__c> oldMap) {
        if (newMap == null || oldMap == null) return;
        Set<Id> changedVesselIds = new Set<Id>();
        for (Id vesselId : newMap.keySet()) {
            Vessel__c before = oldMap.get(vesselId), after = newMap.get(vesselId);
            if (before != null && before.NRT__c != after.NRT__c) changedVesselIds.add(vesselId);
        }
        if (changedVesselIds.isEmpty()) return;
        Set<String> pairs = new Set<String>();
        for (STEM_Extra_Cost__c row : [
            SELECT STEM__c, Supplier__c FROM STEM_Extra_Cost__c
            WHERE STEM__r.Vessel__c IN :changedVesselIds AND Cancelled__c = false
                AND Supplier__c != null AND (Anchorage_Calculation_Version__c != null OR Light_Dues_Calculation_Version__c != null)
        ]) addPair(pairs, row.STEM__c, row.Supplier__c);
        invalidatePairSides(pairs, true, true);
    }

    public static void invalidateForAccountChanges(Map<Id, Account> newMap, Map<Id, Account> oldMap) {
        if (newMap == null || oldMap == null) return;
        Set<Id> bothIds = new Set<Id>();
        Set<Id> costIds = new Set<Id>();
        for (Id id : newMap.keySet()) {
            Account before = oldMap.get(id), after = newMap.get(id);
            if (before != null && (before.Is_Agent__c != after.Is_Agent__c
                || before.Is_Variable__c != after.Is_Variable__c
                || before.Inactive_Suspended__c != after.Inactive_Suspended__c)) bothIds.add(id);
            if (before != null && (before.Supplier_Payment_Term__c != after.Supplier_Payment_Term__c
                || before.Agency_Fee_USD__c != after.Agency_Fee_USD__c
                || before.Agency_Fee_Currency__c != after.Agency_Fee_Currency__c)) costIds.add(id);
        }
        Set<Id> ids = new Set<Id>();
        ids.addAll(bothIds);
        ids.addAll(costIds);
        Set<String> bothPairs = new Set<String>();
        Set<String> costPairs = new Set<String>();
        if (!ids.isEmpty()) {
            for (STEM_Line_Item__c row : [SELECT STEM__c, Original_Supplier__c FROM STEM_Line_Item__c WHERE Original_Supplier__c IN :ids AND Cancelled__c = false])
                addPair(bothIds.contains(row.Original_Supplier__c) ? bothPairs : costPairs, row.STEM__c, row.Original_Supplier__c);
            for (STEM_Extra_Cost__c row : [SELECT STEM__c, Supplier__c FROM STEM_Extra_Cost__c WHERE Supplier__c IN :ids AND Cancelled__c = false])
                addPair(bothIds.contains(row.Supplier__c) ? bothPairs : costPairs, row.STEM__c, row.Supplier__c);
        }
        costPairs.removeAll(bothPairs);
        invalidatePairSides(bothPairs, true, true);
        invalidatePairSides(costPairs, true, false);
    }

    public static void invalidateForNominationChanges(List<Nomination__c> newRecords, Map<Id, Nomination__c> oldMap) {
        // Trader nominations only reroute pending FCOS work. They do not change either
        // financial fingerprint and therefore must not invalidate a confirmed side.
    }

    public static void invalidateForSupplierInvoiceChanges(List<Supplier_Invoice__c> newRecords, Map<Id, Supplier_Invoice__c> oldMap) {
        if (newRecords == null || oldMap == null) return;
        Set<String> pairs = new Set<String>();
        for (Supplier_Invoice__c row : newRecords) {
            Supplier_Invoice__c oldRow = oldMap.get(row.Id);
            if (oldRow != null && changed(row, oldRow, new List<String>{'STEM__c','Supplier__c','Invoice_Amount__c','Invoice_Date__c','Invoice_Due_Date__c','Payment_Term__c'})) {
                addPair(pairs, row.STEM__c, row.Supplier__c);
                addPair(pairs, oldRow.STEM__c, oldRow.Supplier__c);
            }
        }
        invalidatePairSides(pairs, true, false);
    }

    public static void invalidateForStemChanges(List<STEM__c> newRecords, Map<Id, STEM__c> oldMap) {
        if (newRecords == null || oldMap == null) return;
        Set<Id> costStems = new Set<Id>();
        Set<Id> buyerStems = new Set<Id>();
        Set<Id> bothStems = new Set<Id>();
        for (STEM__c row : newRecords) {
            STEM__c oldRow = oldMap.get(row.Id);
            if (oldRow == null) continue;
            if (changed(row, oldRow, new List<String>{'Delivery_Date__c','ETA_Start_Date__c','ETA_End_Date__c','ETB_Start_Date__c','ETB_End_Date__c','ETCD_Start_Date__c','ETCD_End_Date__c','ETD_Start_Date__c','ETD_End_Date__c','CurrencyIsoCode'})) bothStems.add(row.Id);
            // Actual row prices/costs invalidate their own side. Posting an
            // invoice or payment only changes rollups and must not revoke review.
            if (changed(row, oldRow, new List<String>{'Payment_Term__c','Account__c'})) buyerStems.add(row.Id);
        }
        Set<Id> buyerAffectedStems = new Set<Id>();
        buyerAffectedStems.addAll(bothStems);
        buyerAffectedStems.addAll(buyerStems);
        for (STEM__c row : newRecords) {
            if (buyerAffectedStems.contains(row.Id)) row.Variable_Charges_Confirmed__c = false;
        }
        costStems.removeAll(bothStems);
        buyerStems.removeAll(bothStems);
        invalidateStagesForStems(bothStems, true, true, false);
        invalidateStagesForStems(costStems, true, false, false);
        invalidateStagesForStems(buyerStems, false, true, false);
    }

    private static SupplierContext loadSupplierContext(Id stemId, Id supplierId) {
        List<STEM__c> stems = [
            SELECT Id, CreatedDate, Delivery_Date__c,
                ETA_Start_Date__c, ETA_End_Date__c, ETB_Start_Date__c, ETB_End_Date__c,
                ETCD_Start_Date__c, ETCD_End_Date__c, ETD_Start_Date__c, ETD_End_Date__c,
                Variable_Charges_Confirmed__c,
                (SELECT BDN_Delivery_Date__c FROM STEM_Line_Items__r WHERE Cancelled__c = false)
            FROM STEM__c WHERE Id = :stemId LIMIT 1
        ];
        if (stems.isEmpty()) return null;
        SupplierContext context = new SupplierContext();
        context.stem = stems[0];
        if (context.stem.CreatedDate.date() < STEM_CREATED_FROM) {
            context.exactSupplier = true; context.required = false; return context;
        }
        List<Account> accounts = [SELECT Id, Name, Is_Agent__c, Is_Variable__c, Inactive_Suspended__c FROM Account WHERE Id = :supplierId LIMIT 1];
        if (!accounts.isEmpty()) context.supplier = accounts[0];
        context.exactSupplier = exactSupplierIds(stemId).contains(supplierId) && context.supplier != null && context.supplier.Inactive_Suspended__c != true;
        String externalKey = pairKey(stemId, supplierId);
        List<STEM_Variable_Charge_Supplier__c> stages = [
            SELECT Id, STEM__c, Supplier__c, Manual_Review_Required__c, Supplier_Status__c,
                Reviewed_Source_Fingerprint__c, Verified_At__c, Verified_By_Email__c, Revision__c,
                Buyer_Charge_Status__c, Buyer_Charge_Reviewed_Source_Fingerprint__c,
                Buyer_Charge_Confirmed_At__c, Buyer_Charge_Confirmed_By_Email__c, Buyer_Charge_Revision__c
            FROM STEM_Variable_Charge_Supplier__c WHERE External_Key__c = :externalKey LIMIT 1
        ];
        context.stage = stages.isEmpty() ? null : stages[0];
        context.required = context.exactSupplier == true
            && (isVariableChargeAccount(context.supplier) || context.stage?.Manual_Review_Required__c == true);
        return context;
    }

    private static Readiness blockedBuyerApproval(String reason, Id stemId, Id supplierId) {
        Readiness result = blocked(reason, stemId, supplierId, true);
        result.pendingBuyerApproval = true;
        return result;
    }

    private static Readiness blocked(String reason, Id stemId, Id supplierId, Boolean required) {
        return new Readiness(false, required, reason, stemId, supplierId);
    }

    @TestVisible
    private static Actionability calculateActionability(STEM__c stem, List<STEM_Line_Item__c> activeProductLines) {
        Date latestBdnDate;
        if (stem?.Delivery_Date__c == null) {
            for (STEM_Line_Item__c line : activeProductLines) {
                Date bdnDate = line.BDN_Delivery_Date__c;
                if (bdnDate == null) {
                    latestBdnDate = null;
                    break;
                }
                if (latestBdnDate == null || bdnDate > latestBdnDate) latestBdnDate = bdnDate;
            }
        }
        return calculateActionability(stem, !activeProductLines.isEmpty(), latestBdnDate);
    }

    private static Actionability calculateActionability(STEM__c stem, Boolean hasProductLineItems, Date latestBdnDate) {
        Actionability result = new Actionability();
        result.hasProductLineItems = hasProductLineItems == true;
        result.deliveryRequired = result.hasProductLineItems;
        if (result.hasProductLineItems) {
            result.actionBasis = 'delivery_date';
            result.actionBasisDate = stem?.Delivery_Date__c;
            if (result.actionBasisDate == null && latestBdnDate != null) {
                result.actionBasis = 'bdn_delivery_date';
                result.actionBasisDate = latestBdnDate;
            }
        } else {
            Date latestScheduleDate;
            if (stem != null) {
                for (Date candidate : new List<Date>{
                    stem.ETA_Start_Date__c, stem.ETA_End_Date__c,
                    stem.ETB_Start_Date__c, stem.ETB_End_Date__c,
                    stem.ETCD_Start_Date__c, stem.ETCD_End_Date__c,
                    stem.ETD_Start_Date__c, stem.ETD_End_Date__c
                }) if (candidate != null && (latestScheduleDate == null || candidate > latestScheduleDate)) latestScheduleDate = candidate;
            }
            result.actionBasis = latestScheduleDate == null ? 'enquiry_created_date' : 'latest_schedule_date';
            result.actionBasisDate = latestScheduleDate;
            if (result.actionBasisDate == null && stem?.CreatedDate != null) {
                result.actionBasisDate = Date.valueOf(stem.CreatedDate.format('yyyy-MM-dd', 'Asia/Hong_Kong'));
            }
        }
        result.actionableOn = result.actionBasisDate == null ? null : result.actionBasisDate.addDays(1);
        result.ready = result.actionableOn != null && hongKongToday() >= result.actionableOn;
        return result;
    }

    private static Date hongKongToday() {
        return Date.valueOf(System.now().format('yyyy-MM-dd', 'Asia/Hong_Kong'));
    }

    private static String actionabilityReason(Actionability actionability) {
        if (actionability.deliveryRequired == true && actionability.actionableOn == null) {
            return 'Add the Salesforce Delivery Date or record a BDN Delivery Date on each active product line. The final-charge task becomes available the following day.';
        }
        return actionability.actionableOn == null
            ? 'Add an ETA, ETB, ETCD or ETD schedule date so the final-charge task can be scheduled.'
            : 'The final-charge task is available from ' + String.valueOf(actionability.actionableOn) + '.';
    }

    private static Readiness withActionability(Readiness readiness, Actionability actionability) {
        if (readiness == null || actionability == null) return readiness;
        readiness.deliveryRequired = actionability.deliveryRequired;
        readiness.actionBasis = actionability.actionBasis;
        readiness.actionBasisDate = actionability.actionBasisDate;
        readiness.actionableOn = actionability.actionableOn;
        return readiness;
    }

    private static Readiness blockedForActionability(Actionability actionability, Id stemId, Id supplierId, Boolean required) {
        return withActionability(blocked(actionabilityReason(actionability), stemId, supplierId, required), actionability);
    }

    private static Boolean isFinalBuyerInvoice(Invoice__c invoice) {
        return invoice != null && invoice.Proforma__c != true
            && !(String.isNotBlank(invoice.Name) && invoice.Name.toUpperCase().contains('-CN-'));
    }

    private static AuraHandledException messageException(String message) {
        AuraHandledException error = new AuraHandledException(String.isBlank(message) ? 'Variable Charges are not ready.' : message);
        error.setMessage(String.isBlank(message) ? 'Variable Charges are not ready.' : message);
        return error;
    }

    private static Boolean changed(SObject afterRow, SObject beforeRow, List<String> fields) {
        Map<String, Schema.SObjectField> available = afterRow.getSObjectType().getDescribe().fields.getMap();
        for (String field : fields) {
            if (!available.containsKey(field)) continue;
            try {
                if (String.valueOf(afterRow.get(field)) != String.valueOf(beforeRow.get(field))) return true;
            } catch (SObjectException ignored) {
                // Partial records used by service callers cannot prove a change in an unloaded field.
            }
        }
        return false;
    }

    private static String pairKey(Id stemId, Id supplierId) {
        return String.valueOf(stemId) + ':' + String.valueOf(supplierId);
    }

    private static Id safeId(String value) {
        if (String.isBlank(value)) return null;
        try {
            return Id.valueOf(value.trim());
        } catch (Exception ignored) {
            return null;
        }
    }

    private static void addPair(Set<String> pairs, Id stemId, Id supplierId) {
        if (stemId != null && supplierId != null) pairs.add(pairKey(stemId, supplierId));
    }

    private static void addChangedPairs(Set<String> pairs, SObject afterRow, SObject beforeRow, String supplierField) {
        if (afterRow != null) addPair(pairs, (Id)afterRow.get('STEM__c'), (Id)afterRow.get(supplierField));
        if (beforeRow != null) addPair(pairs, (Id)beforeRow.get('STEM__c'), (Id)beforeRow.get(supplierField));
    }

    private static void addProductMembershipChanges(Set<Id> stemIds, STEM_Line_Item__c afterRow, STEM_Line_Item__c beforeRow) {
        Boolean afterActive = afterRow != null && afterRow.Cancelled__c != true;
        Boolean beforeActive = beforeRow != null && beforeRow.Cancelled__c != true;
        if (afterActive && (!beforeActive || afterRow.STEM__c != beforeRow.STEM__c)
            && afterRow.STEM__c != null) stemIds.add(afterRow.STEM__c);
        if (beforeActive && (!afterActive || beforeRow.STEM__c != afterRow.STEM__c)
            && beforeRow.STEM__c != null) stemIds.add(beforeRow.STEM__c);
    }

    private static Map<Id, Date> productBearingStemBdnDates(Set<Id> stemIds) {
        Map<Id, Date> result = new Map<Id, Date>();
        if (stemIds.isEmpty()) return result;
        for (AggregateResult aggregate : [
            SELECT STEM__c stemId, COUNT(Id) activeCount, COUNT(BDN_Delivery_Date__c) datedCount,
                MAX(BDN_Delivery_Date__c) latestBdnDate
            FROM STEM_Line_Item__c
            WHERE STEM__c IN :stemIds AND Cancelled__c = false WITH SYSTEM_MODE GROUP BY STEM__c
        ]) {
            // Keep the key for a product-bearing STEM even when its BDN dates are incomplete.
            result.put((Id)aggregate.get('stemId'), aggregate.get('activeCount') == aggregate.get('datedCount')
                ? (Date)aggregate.get('latestBdnDate') : null);
        }
        return result;
    }

    private static void invalidateChargeRowChanges(Set<String> sharedPairs, Set<String> costPairs,
        Set<String> buyerPairs, Set<Id> productMembershipStems) {
        if (invalidationInProgress) return;
        Set<String> pairs = new Set<String>();
        pairs.addAll(sharedPairs);
        pairs.addAll(costPairs);
        pairs.addAll(buyerPairs);
        Set<Id> stemIds = new Set<Id>();
        stemIds.addAll(productMembershipStems);
        Set<Id> supplierIds = new Set<Id>();
        for (String pair : pairs) {
            stemIds.add((Id)pair.substringBefore(':'));
            supplierIds.add((Id)pair.substringAfter(':'));
        }
        if (stemIds.isEmpty()) return;
        // One bulk read retains old/new pair scope even after the last row is
        // cancelled, deleted or reassigned; current exact membership is insufficient.
        Map<Id, Account> accounts = new Map<Id, Account>([
            SELECT Id, Is_Agent__c, Is_Variable__c, Inactive_Suspended__c
            FROM Account WHERE Id IN :supplierIds WITH SYSTEM_MODE
        ]);
        List<STEM__c> stems = [
            SELECT Id, Variable_Charges_Confirmed__c,
                (SELECT Id, STEM__c, Supplier__c, Manual_Review_Required__c,
                    Supplier_Status__c, Verified_At__c, Verified_By_Email__c,
                    Reviewed_Source_Fingerprint__c, Buyer_Charge_Status__c,
                    Buyer_Charge_Reviewed_Source_Fingerprint__c, Buyer_Charge_Confirmed_At__c,
                    Buyer_Charge_Confirmed_By_Email__c
                 FROM Variable_Charge_Suppliers__r
                 WHERE External_Key__c IN :pairs OR STEM__c IN :productMembershipStems)
            FROM STEM__c WHERE Id IN :stemIds WITH SYSTEM_MODE
        ];
        Set<String> manualPairs = new Set<String>();
        List<STEM_Variable_Charge_Supplier__c> stageUpdates = new List<STEM_Variable_Charge_Supplier__c>();
        for (STEM__c stem : stems) for (STEM_Variable_Charge_Supplier__c stage : stem.Variable_Charge_Suppliers__r) {
            String key = pairKey(stage.STEM__c, stage.Supplier__c);
            if (stage.Manual_Review_Required__c == true) manualPairs.add(key);
            Boolean shared = productMembershipStems.contains(stem.Id) || sharedPairs.contains(key);
            Boolean invalidateCost = shared || costPairs.contains(key);
            Boolean invalidateBuyer = shared || buyerPairs.contains(key);
            if (!invalidateCost && !invalidateBuyer) continue;
            invalidateStage(stage, invalidateCost, invalidateBuyer);
            stageUpdates.add(stage);
        }
        // Every supplier fingerprint includes all active product IDs and any BDN
        // dates used as delivery evidence. Changes revoke both sides across the STEM.
        Set<Id> buyerAffectedStems = new Set<Id>();
        buyerAffectedStems.addAll(productMembershipStems);
        Set<String> buyerAffectedPairs = new Set<String>();
        buyerAffectedPairs.addAll(sharedPairs);
        buyerAffectedPairs.addAll(buyerPairs);
        for (String pair : buyerAffectedPairs) {
            Account supplier = accounts.get((Id)pair.substringAfter(':'));
            if (supplier != null && supplier.Inactive_Suspended__c != true
                && (isVariableChargeAccount(supplier) || manualPairs.contains(pair))) {
                buyerAffectedStems.add((Id)pair.substringBefore(':'));
            }
        }
        List<STEM__c> stemUpdates = new List<STEM__c>();
        for (STEM__c stem : stems) if (buyerAffectedStems.contains(stem.Id) && stem.Variable_Charges_Confirmed__c == true)
            stemUpdates.add(new STEM__c(Id = stem.Id, Variable_Charges_Confirmed__c = false));
        invalidationInProgress = true;
        try {
            if (!stageUpdates.isEmpty()) Database.update(stageUpdates, true, AccessLevel.SYSTEM_MODE);
            if (!stemUpdates.isEmpty()) Database.update(stemUpdates, true, AccessLevel.SYSTEM_MODE);
        } finally {
            invalidationInProgress = false;
        }
    }

    // These private trigger-derived operations only revoke stale approvals. Keep their
    // evidence read-only for traders; API 67 user-mode defaults must not block invalidation.
    private static void invalidateStagesForStems(Set<Id> stemIds, Boolean invalidateCost, Boolean invalidateBuyer, Boolean invalidateStemAggregate) {
        if (invalidationInProgress || stemIds == null || stemIds.isEmpty()) return;
        List<STEM_Variable_Charge_Supplier__c> stages = [
            SELECT Id, STEM__c, Supplier_Status__c, Verified_At__c, Verified_By_Email__c,
                Reviewed_Source_Fingerprint__c, Revision__c, Buyer_Charge_Status__c,
                Buyer_Charge_Reviewed_Source_Fingerprint__c, Buyer_Charge_Confirmed_At__c,
                Buyer_Charge_Confirmed_By_Email__c, Buyer_Charge_Revision__c
            FROM STEM_Variable_Charge_Supplier__c WHERE STEM__c IN :stemIds WITH SYSTEM_MODE
        ];
        invalidationInProgress = true;
        try {
            for (STEM_Variable_Charge_Supplier__c stage : stages) {
                invalidateStage(stage, invalidateCost, invalidateBuyer);
            }
            if (!stages.isEmpty()) Database.update(stages, true, AccessLevel.SYSTEM_MODE);
            if (invalidateBuyer == true && invalidateStemAggregate == true) invalidateStems(stemIds);
        } finally {
            invalidationInProgress = false;
        }
    }

    private static void invalidatePairSides(Set<String> pairs, Boolean invalidateCost, Boolean invalidateBuyer) {
        if (invalidationInProgress || pairs == null || pairs.isEmpty()) return;
        Set<Id> stemIds = new Set<Id>();
        List<STEM_Variable_Charge_Supplier__c> stages = [
            SELECT Id, External_Key__c, STEM__c, Supplier_Status__c, Verified_At__c, Verified_By_Email__c,
                Reviewed_Source_Fingerprint__c, Revision__c, Buyer_Charge_Status__c,
                Buyer_Charge_Reviewed_Source_Fingerprint__c, Buyer_Charge_Confirmed_At__c,
                Buyer_Charge_Confirmed_By_Email__c, Buyer_Charge_Revision__c
            FROM STEM_Variable_Charge_Supplier__c WHERE External_Key__c IN :pairs WITH SYSTEM_MODE
        ];
        for (String pair : pairs) stemIds.add((Id)pair.substringBefore(':'));
        invalidationInProgress = true;
        try {
            for (STEM_Variable_Charge_Supplier__c stage : stages) {
                invalidateStage(stage, invalidateCost, invalidateBuyer);
            }
            if (!stages.isEmpty()) Database.update(stages, true, AccessLevel.SYSTEM_MODE);
            if (invalidateBuyer == true) invalidateStems(stemIds);
        } finally {
            invalidationInProgress = false;
        }
    }

    private static void invalidateStage(STEM_Variable_Charge_Supplier__c stage, Boolean invalidateCost, Boolean invalidateBuyer) {
        if (invalidateCost == true) {
            if (stage.Supplier_Status__c == 'Verified') stage.Supplier_Status__c = 'Invalidated';
            stage.Verified_At__c = null;
            stage.Verified_By_Email__c = null;
            stage.Reviewed_Source_Fingerprint__c = null;
        }
        if (invalidateBuyer == true) {
            if (stage.Buyer_Charge_Status__c == 'Verified') stage.Buyer_Charge_Status__c = 'Invalidated';
            stage.Buyer_Charge_Confirmed_At__c = null;
            stage.Buyer_Charge_Confirmed_By_Email__c = null;
            stage.Buyer_Charge_Reviewed_Source_Fingerprint__c = null;
        }
    }

    private static void invalidateStems(Set<Id> stemIds) {
        if (stemIds == null || stemIds.isEmpty()) return;
        List<STEM__c> stems = [SELECT Id, Variable_Charges_Confirmed__c FROM STEM__c WHERE Id IN :stemIds AND Variable_Charges_Confirmed__c = true WITH SYSTEM_MODE];
        for (STEM__c stem : stems) stem.Variable_Charges_Confirmed__c = false;
        if (!stems.isEmpty()) Database.update(stems, true, AccessLevel.SYSTEM_MODE);
    }
}
