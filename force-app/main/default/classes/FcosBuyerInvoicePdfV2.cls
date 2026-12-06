/** Render and attach a PDF for an exact persisted buyer V2 invoice without changing financial evidence. */
public with sharing class FcosBuyerInvoicePdfV2 {
    private static final Map<Id, String> inFlightFileLinks = new Map<Id, String>();
    private static final Set<String> SYSTEM_FIELDS = new Set<String>{
        'File__c', 'LastModifiedDate', 'LastModifiedById', 'SystemModstamp'
    };
    private static final String HEADER_QUERY = 'SELECT Id, Name, FX_Valuation_Basis__c, FX_Native_Currency__c,'
        + ' FX_Valuation_Date__c, Invoice_Date__c, Document_FX_Confirmed_At__c, Document_FX_Fingerprint__c,'
        + ' Document_FX_Side__c, Document_Currency__c, Document_Native_Amount__c, Document_HKD_Amount__c,'
        + ' Document_FX_Rate__c, Document_FX_Revision__c, Amount__c, Legacy_USD_Charge_Proof__c,'
        + ' Original_Invoice__c, Reissue_Of_Invoice__c, Final_Of_Proforma__c, Proforma__c, Deprecated__c, File__c, Document_Request_Fingerprint__c'
        + ' FROM Invoice__c WHERE Id = :invoiceId';

    public class PdfException extends Exception {}

    /**
     * Must run in a transaction without prior DML: Visualforce PDF rendering is a
     * callout. The caller must separately serialize and revalidate any later file
     * attachment; these bytes alone do not authorize one.
     */
    public static Blob render(Id invoiceId) {
        exactInvoice(invoiceId, false);
        // The page independently reconciles immutable saved lines and presentation;
        // it never invokes the legacy invoice preview or recalculates source rows.
        PageReference page = Page.FcosNativeInvoice;
        page.getParameters().put('id', String.valueOf(invoiceId));
        return Test.isRunningTest() ? Blob.valueOf('V2 buyer invoice PDF test') : page.getContentAsPDF();
    }

    /** Execute as its own request. Rendering precedes both the invoice lock and file DML. */
    public static String attach(Id invoiceId) {
        Fcos_Trading_FX_Setting__c settings = Fcos_Trading_FX_Setting__c.getOrgDefaults();
        if (settings == null || settings.Valuation_V2_Enabled__c != true
            || settings.Valuation_V2_Entry_Enabled__c != true) {
            throw new PdfException('Buyer invoice-date PDF attachment is disabled.');
        }
        Invoice__c beforeRender = exactInvoice(invoiceId, false);
        if (!String.isBlank(beforeRender.File__c)) return verifiedFile(beforeRender);
        Blob body = render(invoiceId);
        Invoice__c locked = exactInvoice(invoiceId, true);
        if (!fileMarker(beforeRender).equals(fileMarker(locked))) {
            throw new PdfException('The exact saved invoice changed during PDF rendering.');
        }
        if (!String.isBlank(locked.File__c)) return verifiedFile(locked);
        if (inFlightFileLinks.containsKey(invoiceId)) throw new PdfException('The file is already being attached.');

        Savepoint beforeFile = Database.setSavepoint();
        try {
            ContentVersion fileVersion = new ContentVersion(Title=locked.Name + '.pdf', PathOnClient=locked.Name + '.pdf',
                Description=fileMarker(locked), VersionData=body, FirstPublishLocationId=invoiceId);
            insert fileVersion;
            Id documentId = [SELECT ContentDocumentId FROM ContentVersion WHERE Id=:fileVersion.Id].ContentDocumentId;
            String fileUrl = Url.getOrgDomainURL().toExternalForm() + '/' + documentId;
            inFlightFileLinks.put(invoiceId, fileUrl);
            update new Invoice__c(Id=invoiceId, File__c=fileUrl);
            if (inFlightFileLinks.containsKey(invoiceId)) {
                throw new PdfException('The saved PDF attachment could not be verified.');
            }
            return verifiedFile(exactInvoice(invoiceId, false));
        } catch (Exception failed) {
            Database.rollback(beforeFile);
            throw failed;
        } finally {
            inFlightFileLinks.remove(invoiceId);
        }
    }

    private static Invoice__c exactInvoice(Id invoiceId, Boolean lockInvoice) {
        if (!FeatureManagement.checkPermission('Fcos_Trading_FX_Entry'))
            throw new PdfException('Native invoice entry is not enabled for this user.');
        if (invoiceId == null || invoiceId.getSObjectType() != Invoice__c.SObjectType)
            throw new PdfException('Select an exact saved buyer invoice.');
        List<Invoice__c> visible = [SELECT Id FROM Invoice__c WHERE Id=:invoiceId WITH USER_MODE];
        if (visible.isEmpty()) throw new PdfException('The buyer invoice is not visible to this user.');
        List<Invoice__c> records = Database.query(HEADER_QUERY + (lockInvoice ? ' FOR UPDATE' : ''));
        if (records.size() != 1) throw new PdfException('The saved buyer invoice is unavailable.');
        if (records[0].Proforma__c == true) requireProformaV2(records[0]);
        else requireFinalV2(records[0]);
        return records[0];
    }

    private static String fileMarker(Invoice__c invoice) {
        if (String.isBlank(invoice.Document_Request_Fingerprint__c)) {
            throw new PdfException('The exact recorded buyer invoice operation is required.');
        }
        String kind = invoice.Proforma__c == true ? 'proforma' : 'invoice';
        return 'FCOS buyer ' + kind + ' v2 ' + invoice.Id + ' ' + invoice.Document_Request_Fingerprint__c
            + ' ' + invoice.Document_FX_Fingerprint__c;
    }

    private static String verifiedFile(Invoice__c invoice) {
        String prefix = Url.getOrgDomainURL().toExternalForm() + '/';
        if (!invoice.File__c.startsWith(prefix)) throw new PdfException('The saved buyer PDF link could not be verified.');
        String suffix = invoice.File__c.substring(prefix.length());
        if (!Pattern.matches('[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?', suffix)) {
            throw new PdfException('The saved buyer PDF link could not be verified.');
        }
        Id documentId = Id.valueOf(suffix);
        if (documentId.getSObjectType() != ContentDocument.SObjectType) {
            throw new PdfException('The saved buyer PDF link could not be verified.');
        }
        Id invoiceId = invoice.Id;
        List<ContentDocumentLink> links = [SELECT Id FROM ContentDocumentLink
            WHERE ContentDocumentId=:documentId AND LinkedEntityId=:invoiceId];
        List<ContentVersion> versions = [SELECT Description, VersionNumber, FirstPublishLocationId, FileExtension
            FROM ContentVersion WHERE ContentDocumentId=:documentId AND IsLatest=true];
        if (links.size() != 1 || versions.size() != 1 || versions[0].VersionNumber != '1'
            || versions[0].FirstPublishLocationId != invoiceId || !'pdf'.equalsIgnoreCase(versions[0].FileExtension)
            || !fileMarker(invoice).equals(versions[0].Description)) {
            throw new PdfException('The saved buyer PDF link could not be verified.');
        }
        return invoice.File__c;
    }

    /** The private map can only be populated by attach after trusted file creation under the exact invoice lock. */
    public static Boolean authorizesFileOnlyChange(Invoice__c current, Invoice__c previous) {
        if (current == null || previous == null || current.Id != previous.Id || !String.isBlank(previous.File__c)
            || String.isBlank(current.File__c) || !current.File__c.equals(inFlightFileLinks.get(current.Id))) return false;
        Map<String, Object> received = current.getPopulatedFieldsAsMap(), original = previous.getPopulatedFieldsAsMap();
        Set<String> changedFields = new Set<String>(received.keySet());
        changedFields.addAll(original.keySet());
        Map<String, Schema.SObjectField> definitions = Invoice__c.SObjectType.getDescribe().fields.getMap();
        for (String field : changedFields) {
            if (SYSTEM_FIELDS.contains(field) || (definitions.containsKey(field) && definitions.get(field).getDescribe().isCalculated())) continue;
            Object oldValue = original.get(field), newValue = received.get(field);
            if (oldValue instanceof String && newValue instanceof String) {
                if (!((String)oldValue).equals((String)newValue)) return false;
            } else if (oldValue != newValue) return false;
        }
        return true;
    }

    public static Boolean consumeFileOnlyChange(Invoice__c current, Invoice__c previous) {
        if (!authorizesFileOnlyChange(current, previous)) return false;
        inFlightFileLinks.remove(current.Id);
        return true;
    }

    private static void requireProformaV2(Invoice__c invoice) {
        if (String.isBlank(invoice.Name) || invoice.FX_Valuation_Basis__c != 'invoice-date-v2'
            || !new Set<String>{'USD', 'EUR', 'HKD'}.contains(invoice.FX_Native_Currency__c)
            || invoice.Invoice_Date__c == null || invoice.FX_Valuation_Date__c != invoice.Invoice_Date__c
            || invoice.Document_FX_Confirmed_At__c == null || String.isBlank(invoice.Document_FX_Fingerprint__c)
            || (invoice.Document_FX_Side__c == null && invoice.FX_Native_Currency__c != 'USD')
            || invoice.Deprecated__c == true || invoice.Final_Of_Proforma__c != null
            || invoice.Original_Invoice__c != null || invoice.Reissue_Of_Invoice__c != null
            || invoice.Legacy_USD_Charge_Proof__c != null) {
            throw new PdfException('A saved, active buyer proforma with an exact reviewed snapshot is required.');
        }
    }

    @TestVisible private static void requireFinalV2(Invoice__c invoice) {
        Boolean legacy = FcosNativeInvoiceController.isLegacyUsdChargeProof(invoice);
        if (invoice != null && invoice.getPopulatedFieldsAsMap().get('Legacy_USD_Charge_Proof__c') != null && !legacy)
            throw new PdfException('The invoice-bound USD charge proof is invalid.');
        if (invoice == null || invoice.Id == null || String.isBlank(invoice.Name)
            || (!legacy && invoice.FX_Valuation_Basis__c != 'invoice-date-v2')
            || (!legacy && !new Set<String>{'USD', 'EUR', 'HKD'}.contains(invoice.FX_Native_Currency__c))
            || invoice.Invoice_Date__c == null || (!legacy && invoice.FX_Valuation_Date__c != invoice.Invoice_Date__c)
            || invoice.Document_FX_Confirmed_At__c == null || String.isBlank(invoice.Document_FX_Fingerprint__c)
            || (!legacy && invoice.Document_FX_Side__c == null) || invoice.Proforma__c == true || invoice.Deprecated__c == true)
            throw new PdfException('A confirmed, active final buyer V2 invoice is required.');
    }
}
