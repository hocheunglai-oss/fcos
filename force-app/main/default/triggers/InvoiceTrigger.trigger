trigger InvoiceTrigger on Invoice__c (before insert, before update, after update, before delete) {
    Map<Id, Invoice__c> standardDeletes;
    if (Trigger.isDelete) {
        standardDeletes = Trigger.oldMap.clone();
        for (Invoice__c invoice : Trigger.old) {
            if (FcosBuyerInvoiceValuationV2.consumeReviewedProformaDeletion(invoice)) standardDeletes.remove(invoice.Id);
        }
    }
    if (Trigger.isBefore) {
        Map<Id,SObject> previousDocuments=new Map<Id,SObject>();
        if(Trigger.isUpdate || Trigger.isDelete) for(SObject previousDocument:Trigger.old) previousDocuments.put(previousDocument.Id,previousDocument);
        FcosTradeDocumentService.guardDocuments(Trigger.isDelete?standardDeletes.values():Trigger.new,previousDocuments,Trigger.isDelete);
    }

    if(!ContextManager.avoidInvoiceFiring){
        if(Trigger.isBefore && (Trigger.isInsert || Trigger.isUpdate)){
            if (Trigger.isInsert) {
                MasterContractInvoiceReadinessService.assertInvoiceRecordsAllowed(Trigger.new);
            } else {
                MasterContractInvoiceReadinessService.assertInvoiceTransitionsAllowed(Trigger.newMap, Trigger.oldMap);
            }
            if (Trigger.isInsert) {
                VariableChargeInvoiceReadinessService.assertInvoiceRecordsAllowed(Trigger.new);
            } else {
                VariableChargeInvoiceReadinessService.assertInvoiceTransitionsAllowed(Trigger.newMap, Trigger.oldMap);
            }
        }
        if(Trigger.isUpdate && Trigger.isAfter){
            Map<Id, Invoice__c> businessUpdates = Trigger.newMap.clone();
            for (Invoice__c current : Trigger.new) {
                if (FcosBuyerInvoicePdfV2.consumeFileOnlyChange(current, Trigger.oldMap.get(current.Id))) {
                    businessUpdates.remove(current.Id);
                }
            }
            if (!businessUpdates.isEmpty()) InvoiceTriggerHandler.updateLineItemsAndExtraCosts(businessUpdates);
        }
        if (Trigger.isDelete && Trigger.isBefore && !standardDeletes.isEmpty()) {
            InvoiceTriggerHandler.updateMyobInvoices(standardDeletes);
            InvoiceTriggerHandler.deleteContentDocuments(standardDeletes);
            InvoiceTriggerHandler.updateLineItemsAndExtraCosts(standardDeletes);
        }
    }
}
