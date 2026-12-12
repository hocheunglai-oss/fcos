import assert from 'node:assert/strict';
import test from 'node:test';
import { equivalentStaffPaymentBootstrapField as equivalent } from '../scripts/deploy-salesforce-reviewed-manifest.mjs';

// Exact reviewed source and DEVEE Metadata API readback; preserve bytes.
const pairs = [
  {
    "name": "objects/Fcos_Trading_FX_Setting__c/fields/Staff_Payment_FX_Enabled__c.field-meta.xml",
    "source": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<CustomField xmlns=\"http://soap.sforce.com/2006/04/metadata\">\n    <fullName>Staff_Payment_FX_Enabled__c</fullName>\n    <description>Enables new signed bank amounts in the existing Payment and remittance entry flow.</description>\n    <label>Staff Payment FX Enabled</label>\n    <defaultValue>false</defaultValue>\n    <type>Checkbox</type>\n</CustomField>\n",
    "native": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<CustomField xmlns=\"http://soap.sforce.com/2006/04/metadata\">\n    <fullName>Staff_Payment_FX_Enabled__c</fullName>\n    <defaultValue>false</defaultValue>\n    <description>Enables new signed bank amounts in the existing Payment and remittance entry flow.</description>\n    <label>Staff Payment FX Enabled</label>\n    <trackTrending>false</trackTrending>\n    <type>Checkbox</type>\n</CustomField>\n"
  },
  {
    "name": "objects/Payment__c/fields/Cash_Valuation_Status__c.field-meta.xml",
    "source": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<CustomField xmlns=\"http://soap.sforce.com/2006/04/metadata\">\n    <fullName>Cash_Valuation_Status__c</fullName>\n    <description>Read-only status of actual bank cash and remittance allocation evidence.</description>\n    <formula>IF(NOT(Staff_Cash_Recorded__c), \"\", IF(NOT(ISBLANK(Remittance__c)), \"Remittance allocation\", IF(ISBLANK(Payment_Date_USD__c), \"Pending approved payment-date rate\", \"Valued\")))</formula>\n    <formulaTreatBlanksAs>BlankAsBlank</formulaTreatBlanksAs>\n    <label>Cash Valuation Status</label>\n    <type>Text</type>\n</CustomField>\n",
    "native": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<CustomField xmlns=\"http://soap.sforce.com/2006/04/metadata\">\n    <fullName>Cash_Valuation_Status__c</fullName>\n    <description>Read-only status of actual bank cash and remittance allocation evidence.</description>\n    <externalId>false</externalId>\n    <formula>IF(NOT(Staff_Cash_Recorded__c), &quot;&quot;, IF(NOT(ISBLANK(Remittance__c)), &quot;Remittance allocation&quot;, IF(ISBLANK(Payment_Date_USD__c), &quot;Pending approved payment-date rate&quot;, &quot;Valued&quot;)))</formula>\n    <label>Cash Valuation Status</label>\n    <required>false</required>\n    <trackTrending>false</trackTrending>\n    <type>Text</type>\n    <unique>false</unique>\n</CustomField>\n"
  }
];
const fingerprint = '78f342612c60278290572b211811f0e7820e3c75059c15db8284656c4639f372';
test('staff payment bootstrap accepts only the two exact observed serialization pairs', () => {
  for (const {name, source, native} of pairs) {
    assert.equal(equivalent(fingerprint, name, Buffer.from(source), Buffer.from(native)), true);
    assert.equal(equivalent('0'.repeat(64), name, Buffer.from(source), Buffer.from(native)), false);
    assert.equal(equivalent(fingerprint, name + '.other', Buffer.from(source), Buffer.from(native)), false);
    assert.equal(equivalent(fingerprint, name, Buffer.from(native), Buffer.from(source)), false);
    assert.equal(equivalent(fingerprint, name, Buffer.from(source + ' '), Buffer.from(native)), false);
    assert.equal(equivalent(fingerprint, name, Buffer.from(source), Buffer.from(native + ' ')), false);
  }
  const [toggle, formula] = pairs;
  assert.equal(equivalent(fingerprint, toggle.name, Buffer.from(toggle.source.replace('false','true')), Buffer.from(toggle.native)), false);
  assert.equal(equivalent(fingerprint, toggle.name, Buffer.from(toggle.source), Buffer.from(toggle.native.replace('false','true'))), false);
  assert.equal(equivalent(fingerprint, formula.name, Buffer.from(formula.source.replace('Valued','Other')), Buffer.from(formula.native)), false);
  assert.equal(equivalent(fingerprint, formula.name, Buffer.from(formula.source), Buffer.from(formula.native.replace('Valued','Other'))), false);
  assert.equal(equivalent(fingerprint, toggle.name, Buffer.from(formula.source), Buffer.from(formula.native)), false);
});
