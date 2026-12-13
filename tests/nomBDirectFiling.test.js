import test from 'node:test';
import assert from 'node:assert/strict';
import { directNomBFilingTime } from '../api/_missingNomBWeekly.js';

const stem = 'a0H000000000000AAA';
const nomination = 'a0N000000000000AAA';
const document = '069000000000000AAA';
const version = '068000000000000AAA';
const fixture = {
  fact: {
    stem: { Id:stem, CreatedDate:'2026-12-02T00:00:00Z' },
    nomination: { Id:nomination }, deadlineOwner: { id:'owner' }, waived:false, filedAt:null,
    documents: [{
      LinkedEntityId:nomination, ContentDocumentId:document,
      ContentDocument: { Id:document, LatestPublishedVersionId:version, IsDeleted:false },
    }],
  },
  confirmation: {
    Id:nomination, STEM__c:stem, IsDeleted:false, Deprecated__c:false,
    RecordType: { DeveloperName:'Buyer' }, CreatedDate:'2026-12-03T00:00:00Z',
  },
  versions: [{
    Id:version, ContentDocumentId:document, FirstPublishLocationId:nomination,
    VersionNumber:'1', IsLatest:true, PublishStatus:'P', CreatedDate:'2026-12-07T23:59:59.999+0800',
  }],
  asOf:'2026-12-14T00:00:00Z',
};
const check = x => directNomBFilingTime(x.fact, x.confirmation, x.versions, x.asOf);
test('direct filing uses the published version timestamp with its timezone', () => {
  assert.equal(check(fixture), '2026-12-07T15:59:59.999Z');
});
for (const [key, value] of Object.entries({
  'fact.waived':true, 'fact.filedAt':fixture.asOf, 'fact.deadlineOwner':null, 'fact.stem.IsDeleted':true,
  'confirmation.STEM__c':nomination, 'confirmation.Deprecated__c':true, 'confirmation.Id':stem,
  'confirmation.IsDeleted':true, 'confirmation.RecordType.DeveloperName':'Seller',
  'fact.documents.0.LinkedEntityId':stem, 'fact.documents.0.ContentDocument.LatestPublishedVersionId':document,
  'fact.documents.0.ContentDocument.IsDeleted':true, 'versions.0.FirstPublishLocationId':stem,
  'versions.0.VersionNumber':'2', 'versions.0.IsLatest':false, 'versions.0.PublishStatus':'D',
  'versions.0.ContentDocumentId':version, 'versions.0.CreatedDate':'2026-11-29T00:00:00Z',
  asOf:'2026-12-06T00:00:00Z', 'confirmation.CreatedDate':null, 'fact.documents.1':fixture.fact.documents[0],
  'versions.1':fixture.versions[0], versions:[], 'fact.documents':[],
})) {
  test('withhold direct filing credit for inconsistent or incomplete ' + key, () => {
    const sample = structuredClone(fixture);
    const path = key.split('.');
    const field = path.pop();
    path.reduce((object, part) => object[part], sample)[field] = value;
    assert.equal(check(sample), null);
  });
}

for (const time of ['2026-12-07T12:00:00', '2026-12-07T24:00:00Z', '2026-11-31T15:59:59Z', 'bad']) {
  test('reject ambiguous Salesforce publication timestamp ' + time, () => {
    const sample = structuredClone(fixture);
    sample.versions[0].CreatedDate = time;
    assert.equal(check(sample), null);
  });
}
