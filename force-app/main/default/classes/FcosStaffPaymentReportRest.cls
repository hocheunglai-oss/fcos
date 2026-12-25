/** Fixed-purpose reader for the dedicated FCOS cash reporter. Payment object and field grants are unnecessary. */
@RestResource(urlMapping='/fcos/trade-fx/staff-payment-report')
global without sharing class FcosStaffPaymentReportRest {
    private static final Integer MAX_EVENTS = 5000;
    private static final Map<String,Set<String>> CASH_TYPES = new Map<String,Set<String>>{
        'Buy'=>new Set<String>{'Payable','Payable_Remittance'},
        'Sell'=>new Set<String>{'Receivable','Receivable_Remittance'}
    };

    @HttpGet
    global static void report() {
        RestContext.response.addHeader('Content-Type','application/json');
        RestContext.response.addHeader('Cache-Control','no-store');
        if (!FeatureManagement.checkPermission('Fcos_Trading_FX_Staff_Report')) {
            respond(403,new Map<String,Object>{'ok'=>false});
            return;
        }
        Map<String,String> params = RestContext.request.params;
        Set<String> allowed = new Set<String>{'fromDate','toDate','direction'};
        if (params == null || !allowed.containsAll(params.keySet())) {
            respond(400,new Map<String,Object>{'ok'=>false});
            return;
        }
        Date first = isoDate(params.get('fromDate')), last = isoDate(params.get('toDate'));
        String direction = params.get('direction');
        if (first == null || last == null || first.daysBetween(last) < 0 || first.daysBetween(last) >= 365
            || (direction != null && !CASH_TYPES.containsKey(direction))) {
            respond(400,new Map<String,Object>{'ok'=>false});
            return;
        }
        Set<String> types = new Set<String>();
        if (direction == null) { types.addAll(CASH_TYPES.get('Buy')); types.addAll(CASH_TYPES.get('Sell')); }
        else types.addAll(CASH_TYPES.get(direction));
        Integer readLimit = MAX_EVENTS+1;
        String basis = FcosTradeValuation.CASH_BASIS;
        List<Payment__c> records = [
            SELECT Id,RecordType.DeveloperName,Date__c,Cash_Event__c,Remittance__c,Staff_Cash_Recorded__c,
                FX_Native_Currency__c,Payment_Native_Amount__c,Payment_Date_USD__c,Payment_FX_Rate__c,Payment_FX_Revision__c,
                Payment_FX_Effective_From__c,Payment_FX_Effective_To__c,FX_Valuation_Basis__c
            FROM Payment__c WHERE Date__c >= :first AND Date__c <= :last AND RecordType.DeveloperName IN :types
            AND Staff_Cash_Recorded__c = true AND FX_Valuation_Basis__c = :basis
            AND Remittance__c = null AND Cash_Event__c = null WITH SYSTEM_MODE ORDER BY Date__c,Id LIMIT :readLimit
        ];
        // Salesforce REST does not support 422 as an explicit response status.
        if (records.size() > MAX_EVENTS) {
            respond(200,new Map<String,Object>{'ok'=>false,'limit'=>true});
            return;
        }
        List<Map<String,Object>> rows = new List<Map<String,Object>>();
        for (Payment__c row : records) {
            rows.add(new Map<String,Object>{
                'Id'=>row.Id, 'Date__c'=>row.Date__c, 'RecordType'=>new Map<String,Object>{'DeveloperName'=>row.RecordType.DeveloperName},
                'Cash_Event__c'=>row.Cash_Event__c, 'Remittance__c'=>row.Remittance__c,
                'Staff_Cash_Recorded__c'=>row.Staff_Cash_Recorded__c, 'FX_Native_Currency__c'=>row.FX_Native_Currency__c,
                'Payment_Native_Amount__c'=>decimalText(row.Payment_Native_Amount__c), 'Payment_Date_USD__c'=>decimalText(row.Payment_Date_USD__c),
                'Payment_FX_Rate__c'=>decimalText(row.Payment_FX_Rate__c), 'Payment_FX_Revision__c'=>row.Payment_FX_Revision__c,
                'Payment_FX_Effective_From__c'=>row.Payment_FX_Effective_From__c, 'Payment_FX_Effective_To__c'=>row.Payment_FX_Effective_To__c,
                'FX_Valuation_Basis__c'=>row.FX_Valuation_Basis__c
            });
        }
        respond(200,new Map<String,Object>{'ok'=>true,'version'=>1,'records'=>rows});
    }

    private static Date isoDate(String value) {
        if (value == null || !Pattern.matches('[0-9]{4}-[0-9]{2}-[0-9]{2}',value)) return null;
        try { return Date.valueOf(value); }
        catch (TypeException invalid) { return null; }
    }

    private static String decimalText(Decimal value) { return value == null ? null : String.valueOf(value); }

    private static void respond(Integer status, Map<String,Object> body) {
        RestContext.response.statusCode = status;
        RestContext.response.responseBody = Blob.valueOf(JSON.serialize(body));
    }
}
