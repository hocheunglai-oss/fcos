@IsTest
private class FcosBuyerInvoiceHkdV2Test {
    @TestSetup static void fixture() { FcosBuyerInvoiceForeignV2Fixtures.fixture('HKD'); }
    @IsTest static void reviewAndIssue() {
        FcosBuyerInvoiceForeignV2Fixtures.exercise('HKD', '00000000-abcd-4123-8123-000000000102');
    }
    @IsTest static void reviewedProformaAndFinalUseTheirOwnFinanceDates() {
        FcosBuyerInvoiceForeignV2Fixtures.exerciseProformaAndFinal('HKD');
    }
}
