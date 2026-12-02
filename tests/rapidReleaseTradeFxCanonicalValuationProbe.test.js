import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCanonicalValuationApex, readCanonicalValuationReceipt } from '../scripts/lib/rapid-release/trade-fx-canonical-valuation-probe.mjs';

const cases=[{pair:'EUR/USD',date:'2026-12-01'},{pair:'USD/HKD',date:'2026-12-01'},{pair:'USD/HKD',date:'2026-11-01'}];
test('generates one fixed canonical endpoint with no DML or credential material',()=>{
  const body=buildCanonicalValuationApex(cases);
  assert.match(body,/https:\/\/fcos\.fcuno\.com\/api\/salesforce\/company-fx/);
  assert.match(body,/00D2x000000Ei4oEAC/);
  assert.match(body,/Valuation_V2_Entry_Enabled__c/);
  assert.doesNotMatch(body,/\b(?:insert|update|delete|upsert)\b/i);
  assert.match(body,/Limits\.getDmlStatements/);
  assert.match(body,/formatGmt\('yyyy-MM-dd\\'T\\'/);
});
test('fails closed on dates and pairs that could alter the generated Apex',()=>{
  assert.throws(()=>buildCanonicalValuationApex([{...cases[0],date:"2026-12-01');"},...cases.slice(1)]));
  assert.throws(()=>buildCanonicalValuationApex([{...cases[0],date:'2026-02-30'},...cases.slice(1)]));
  assert.throws(()=>buildCanonicalValuationApex([{...cases[0],pair:'EUR/HKD'},...cases.slice(1)]));
});
test('requires one successful native receipt and ignores other logs',()=>{
  const row='10:12:00.0 (1)|USER_DEBUG|[1]|ERROR|FCOS_CANONICAL_V2_ACTIVATION_PROBE=[{"httpStatus":200}]';
  const runtime={status:0,result:{compiled:true,success:true,logs:'other\n'+row}};
  assert.equal(readCanonicalValuationReceipt(runtime)[0].httpStatus,200);
  assert.throws(()=>readCanonicalValuationReceipt({...runtime,status:1}));
  assert.throws(()=>readCanonicalValuationReceipt({...runtime,result:{...runtime.result,logs:row+'\n'+row}}));
});
