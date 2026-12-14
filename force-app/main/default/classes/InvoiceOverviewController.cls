public class InvoiceOverviewController {
	@AuraEnabled
    public static List<STEM__c> getStems(String keyWord, String keywordAccount, Date expectedDeliveryDateFilter, 
    Date deliveryDateFilter, Date invoiceDueDateFilter, Integer limitSize, Integer offsetValue) {
		String keyWordFilter = keyWord != null ? '%' + keyWord + '%' : '%%';
        String keyWordAccountFilter = keywordAccount != null ? '%' + keywordAccount + '%' : '%%';
        system.debug(keyWordFilter);
        Set<String> stemIds = new Set<String>();
		Date fourteenDayBefore =  Date.today().addDays(-14);
        for (STEM_Line_Item__c lineItem : [
            SELECT STEM__c FROM STEM_Line_Item__c 
            WHERE Payment_Term__c = 'CIA' AND STEM__r.Invoice_Date__c >= 2025-01-01 
            AND STEM__r.Invoice_Status__c = 'Invoiced' AND STEM__r.Delivery_Date__c <=: fourteenDayBefore
        ]) {
            if (lineItem.STEM__c != null) {
                stemIds.add('\'' + String.valueOf(lineItem.STEM__c) + '\'');
            }
        }
        
        for (STEM_Extra_Cost__c extraCost : [
            SELECT STEM__c FROM STEM_Extra_Cost__c
            WHERE RecordType.Name = 'STEM Charge' AND Payment_Term__c = 'CIA' AND STEM__r.Invoice_Date__c >= 2025-01-01 
            AND STEM__r.Invoice_Status__c = 'Invoiced' AND STEM__r.Delivery_Date__c <=: fourteenDayBefore
        ]) {
            if (extraCost.STEM__c != null) {
                stemIds.add('\'' + String.valueOf(extraCost.STEM__c) + '\'');
            }
        }
        
        Set<String> supplierMatchingStemIds = new Set<String>();
        for (STEM_Line_Item__c item : [
            SELECT STEM__c FROM STEM_Line_Item__c 
            WHERE Original_Supplier__r.Name LIKE :keyWordAccountFilter
        ]) {
            if (item.STEM__c != null) {
                supplierMatchingStemIds.add('\'' + String.valueOf(item.STEM__c) + '\'');
            }
        }
    
        for (STEM_Extra_Cost__c extraCost : [
            SELECT STEM__c FROM STEM_Extra_Cost__c 
            WHERE Supplier__r.Name LIKE :keyWordAccountFilter
        ]) {
            if (extraCost.STEM__c != null) {
                supplierMatchingStemIds.add('\'' + String.valueOf(extraCost.STEM__c) + '\'');
            }
        }
    
        String query = 'SELECT Id, Name, Account__c, Account__r.Name, Expected_Delivery_Date__c, Expected_Delivery_Date_Payment_Term__c, ' +
                       'Delivery_Date__c, Payment_Term__c, Invoice_Due_Date__c, ' +
                       '(SELECT Id, Payment_Term__c, Original_Supplier__c, Original_Supplier__r.Name FROM STEM_Line_Items__r), ' +
                       '(SELECT Id, Payment_Term__c, Supplier__c, Supplier__r.Name FROM STEM_Extra_Costs__r WHERE RecordType.Name = \'STEM Charge\'), ' +
                       '(SELECT Id, Payment_Term__c, Supplier__c, Supplier__r.Name, Invoice_Due_Date__c FROM Supplier_Invoices__r) ' +
                       'FROM STEM__c WHERE RecordType.Name = \'Originated\' AND Invoice_Date__c >= 2025-01-01 ' +
                       'AND (Name LIKE \'' + keyWordFilter + '\' AND (Account__r.Name LIKE \'' + keyWordAccountFilter + '\'';
        
        if (!supplierMatchingStemIds.isEmpty()) {
            query += ' OR Id IN (' + String.join(supplierMatchingStemIds, ',') + ')';
        }
        
        query += ')) ';
        
        Date sevenDayBefore = Date.today().addDays(-7);
		String sevenDayBeforeStr = DateTime.newInstance(sevenDayBefore, Time.newInstance(0, 0, 0, 0)).format('yyyy-MM-dd');
        Date sevenDayAfter = Date.today().addDays(7);
		String sevenDayAfterStr = DateTime.newInstance(sevenDayAfter, Time.newInstance(0, 0, 0, 0)).format('yyyy-MM-dd');
		Date oneDayAfter = Date.today().addDays(1); 
		String oneDayAfterStr = DateTime.newInstance(oneDayAfter, Time.newInstance(0, 0, 0, 0)).format('yyyy-MM-dd');

        
        query += 'AND (' +
         '(Invoice_Status__c != \'Invoiced\' AND Expected_Delivery_Date__c <= ' + sevenDayBeforeStr + ') ' +
         ' OR ' +
         '(Invoice_Status__c != \'Invoiced\' AND Expected_Delivery_Date_Payment_Term__c <= ' + oneDayAfterStr + ') ' +
         ' OR ' +
         '(Invoice_Status__c != \'Invoiced\' AND Expected_Delivery_Date_Payment_Term__c <= ' + sevenDayAfterStr + ') ';

        if (!stemIds.isEmpty()) {
            query += ' OR (Id IN (' + String.join(stemIds, ',') + ')) ';
        }
        
        query += ') ';
        
        if (expectedDeliveryDateFilter != null) {
            String expectedDeliveryDateFilterStr = DateTime.newInstance(expectedDeliveryDateFilter, Time.newInstance(0, 0, 0, 0)).format('yyyy-MM-dd');
            query += 'AND Expected_Delivery_Date__c >= ' + expectedDeliveryDateFilterStr + ' ';
        }
        if (deliveryDateFilter != null) {
            String deliveryDateFilterStr = DateTime.newInstance(deliveryDateFilter, Time.newInstance(0, 0, 0, 0)).format('yyyy-MM-dd');
            query += 'AND Delivery_Date__c >= ' + deliveryDateFilterStr + ' ';
        }
        if (invoiceDueDateFilter != null) {
            String invoiceDueDateFilterStr = DateTime.newInstance(invoiceDueDateFilter, Time.newInstance(0, 0, 0, 0)).format('yyyy-MM-dd');
            query += 'AND Invoice_Due_Date__c >= ' + invoiceDueDateFilterStr + ' ';
        }
        
        query += 'ORDER BY Name LIMIT ' + limitSize + ' OFFSET ' + offsetValue;
        system.debug(query);
        return Database.query(query);
    }
    
    @AuraEnabled
	public static EmailData getEmailData(String stemId, String supplierId) {
        STEM__c stem = [SELECT Id, Enquiry__c, Account__r.Name, KeyStem__c, Vessel__r.Name, Port__r.Name, Expected_Delivery_Date__c
                        FROM STEM__c WHERE Id =: stemId LIMIT 1];
		EmailData emailData = new EmailData();
        Account supplier = [SELECT Id, Accounts_Email__c, Name
                            FROM Account WHERE Id =: supplierId];
        List<Supplier_Invoice__c> supplierInvoices = [SELECT Id, Supplier_Delivery_Date__c FROM SUpplier_Invoice__c WHERE STEM__c =: stemId AND Supplier__c =: supplierId];
        Date supplierDeliveryDate = !supplierInvoices.isEmpty() ? supplierInvoices[0].Supplier_Delivery_Date__c : stem.Expected_Delivery_Date__c;
        emailData.toAddress = supplier.Accounts_Email__c;
        emailData.toBCCAddress = 'laureen@cosulich.com.hk,louisa@cosulich.com.hk';
		emailData.subject = 'Urgent Request for Invoice and BDN - M/V ' + stem.Vessel__r.Name + ' at ' + stem.Port__r.Name + ' on ' + supplierDeliveryDate.format();
        emailData.textBody = 'To ' + supplier.Name;
        emailData.textBody += '\n\n';
		emailData.textBody += 'I kindly request your prompt assistance in sending the invoice and Bunker Delivery Note (BDN) for M/V ';
		emailData.textBody += stem.Vessel__r.Name + ' at ' + stem.Port__r.Name + ' on ' + supplierDeliveryDate.format() + '.';
		emailData.textBody += 'Your swift cooperation on this matter will be highly appreciated.';
        emailData.textBody += '\n\n';
        emailData.textBody += 'Thank you in advance for your kind assistance.' + '\n\n';
        emailData.textBody += 'Best Regards,' + '\n';
		emailData.textBody += 'Fratelli Cosulich Bunkers (HK) Ltd' + '\n';
        emailData.textBody += 'Units 02-03, 23/F, Plaza 228, 228 Wan Chai Road, Hong Kong' + '\n';
		emailData.textBody += 'Office: +852 25299138 | Email: accounts@cosulich.com.hk' + '\n';
		return emailData;
	}
    
    @AuraEnabled
	public static void sendEmail(EmailData emailData) {
		Messaging.SingleEmailMessage mail = new Messaging.SingleEmailMessage();
		List<String> toAddresses = emailData.toAddress.split(',');
		mail.setToAddresses(toAddresses);

        String senderEmail = getOrgWideEmail();
        OrgWideEmailAddress owEmail = [SELECT Id FROM OrgWideEmailAddress WHERE Address = :senderEmail LIMIT 1];
		mail.setReplyTo(senderEmail);
        mail.setOrgWideEmailAddressId(owEmail.Id);

		if (emailData.toCCAddress != null && String.isNotBlank(emailData.toCCAddress)){
			List<String> toCCAddresses = emailData.toCCAddress.split(',');
			mail.setCcAddresses(toCCAddresses);
		}
		if (emailData.toBCCAddress != null && String.isNotBlank(emailData.toBCCAddress)){
			List<String> toBCCAddresses = emailData.toBCCAddress.split(',');
			mail.setBccAddresses(toBCCAddresses);
		}
		mail.setSubject(emailData.subject);
		mail.setPlainTextBody(emailData.textBody);
		Messaging.sendEmail(new Messaging.SingleEmailMessage[] { mail });
	}
    
    private static String getOrgWideEmail() {
        try {
            Email_Configuration__mdt emailConfig = [
                SELECT Email_Address__c 
                FROM Email_Configuration__mdt  
                LIMIT 1
            ];
            return emailConfig.Email_Address__c;
        } catch (Exception e) {
            System.debug('Error fetching email config: ' + e.getMessage());
            return null;
        }
    }
    
    public class EmailData {
		@AuraEnabled public String toAddress{get;set;}
		@AuraEnabled public String toCCAddress{get;set;}
		@AuraEnabled public String toBCCAddress{get;set;}
		@AuraEnabled public String senderDisplayName{get;set;}
		@AuraEnabled public String subject{get;set;}
		@AuraEnabled public String textBody{get;set;}
        @AuraEnabled public String stemId{get;set;}
	}
}