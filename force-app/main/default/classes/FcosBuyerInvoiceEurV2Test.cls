@IsTest
private class FcosBuyerInvoiceEurV2Test {
    @TestSetup static void fixture() { FcosBuyerInvoiceForeignV2Fixtures.fixture('EUR',true); }
    @IsTest static void reviewAndIssue() {
        FcosBuyerInvoiceForeignV2Fixtures.exercise('EUR', '00000000-abcd-4123-8123-000000000101');
    }
    @IsTest static void reviewedHkdSupplierOnTheSameEurBuyerStem() {
        FcosBuyerInvoiceForeignV2Fixtures.exerciseMixedSupplier();
    }

    @IsTest static void reviewedProformaAndFinalUseTheirOwnFinanceDates() {
        FcosBuyerInvoiceForeignV2Fixtures.exerciseProformaAndFinal('EUR');
    }
}
