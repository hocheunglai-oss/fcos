trigger TradeCashValuationTrigger on Trade_Cash_Valuation__c (before insert, before update, before delete, after undelete) {
    FcosTradeCashService.guardCashValuation(Trigger.isDelete ? Trigger.old : Trigger.new, Trigger.isInsert);
}
