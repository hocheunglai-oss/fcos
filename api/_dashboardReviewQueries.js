export function dashboardReviewQueries({
    exceptionReviewMode, whereClause, monthlyWhereClause, baseWhere, plFields,
    hasStatus, hasType, hasDisputeStatus, hasDispute, accountField, buyerAmountField,
    supplierAmountField, totalCostsField, buyerNameField, expectedDeliveryField,
}) {
  return [
    {
      soql: `SELECT COUNT(Id) total FROM stem__c ${whereClause}`,
      softFail: !exceptionReviewMode,
    },
    !exceptionReviewMode && hasStatus
      ? {
          soql: `SELECT Status__c val, COUNT(Id) total FROM stem__c ${whereClause} GROUP BY Status__c`,
          softFail: !exceptionReviewMode,
        }
      : null,
    !exceptionReviewMode && hasType
      ? {
          soql: `SELECT Type__c val, COUNT(Id) total FROM stem__c ${whereClause} GROUP BY Type__c`,
          softFail: !exceptionReviewMode,
        }
      : null,
    {
      soql: exceptionReviewMode
        ? `SELECT ${plFields.join(', ')} FROM stem__c ${whereClause} ORDER BY Id ASC LIMIT 750`
        : `SELECT ${plFields.join(', ')} FROM stem__c ${whereClause} ORDER BY Delivery_Date__c DESC NULLS LAST, CreatedDate DESC LIMIT 3000`,
      limit: 3000,
      softFail: !exceptionReviewMode,
    },
    !exceptionReviewMode && hasDisputeStatus
      ? {
          soql: `SELECT COUNT(Id) total FROM stem__c WHERE Dispute_Status__c != 'No Dispute' AND Dispute_Status__c != null${baseWhere ? ` AND (${baseWhere})` : ''}`,
          softFail: !exceptionReviewMode,
        }
      : !exceptionReviewMode && hasDispute
        ? {
            soql: `SELECT COUNT(Id) total FROM stem__c WHERE Dispute__c = true${baseWhere ? ` AND (${baseWhere})` : ''}`,
            softFail: !exceptionReviewMode,
          }
        : null,
    !exceptionReviewMode && accountField
      ? {
          soql: `SELECT ${accountField} acct, COUNT(Id) cnt FROM stem__c ${whereClause} GROUP BY ${accountField}`,
          softFail: !exceptionReviewMode,
        }
      : null,
    !exceptionReviewMode && buyerAmountField
      ? {
          soql: `SELECT SUM(${buyerAmountField}) total FROM stem__c ${whereClause}`,
          softFail: !exceptionReviewMode,
        }
      : null,
    !exceptionReviewMode && supplierAmountField
      ? {
          soql: `SELECT SUM(${supplierAmountField}) total FROM stem__c ${whereClause}`,
          softFail: !exceptionReviewMode,
        }
      : null,
    !exceptionReviewMode && totalCostsField
      ? {
          soql: `SELECT SUM(${totalCostsField}) total FROM stem__c ${whereClause}`,
          softFail: !exceptionReviewMode,
        }
      : null,
    !exceptionReviewMode
      ? {
          soql: `SELECT Id, Delivery_Date__c, ${buyerAmountField || 'Total_Invoice_Amount__c'}, ${supplierAmountField || 'Total_Invoiced_Amount_From_Suppliers__c'}, ${totalCostsField || 'Costs_Total__c'}, QLIK_STEM_Line_Item_Total_Cost__c, QLIK_Costs_Total_Cost__c FROM stem__c ${whereClause} LIMIT 3000`,
          limit: 3000,
          softFail: !exceptionReviewMode,
        }
      : null,
    !exceptionReviewMode
      ? {
          soql: `SELECT Id, Delivery_Date__c${expectedDeliveryField ? `, ${expectedDeliveryField}` : ''}, ${buyerNameField ? `${buyerNameField}, ` : ''}${buyerAmountField || 'Total_Invoice_Amount__c'}, ${supplierAmountField || 'Total_Invoiced_Amount_From_Suppliers__c'}, QLIK_STEM_Line_Item_Total_Cost__c, QLIK_Costs_Total_Cost__c FROM stem__c ${monthlyWhereClause} LIMIT 3000`,
          limit: 3000,
          softFail: !exceptionReviewMode,
        }
      : null,
  ];
}
