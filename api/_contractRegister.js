import { randomUUID } from 'node:crypto';
import { activeVersion, check, createAgreement, deadline, hash, text } from './_termsWorkflow.js';

export function registerRows(records, today) {
  return records.filter(a => !a.library).flatMap(a => a.approvals.map(p => {
    const current = activeVersion(a, p.entity, today);
    const file = a.files.find(f => f.id === p.evidenceId && f.kind === 'signed-contract');
    return {
      agreementId: a.id, approvalId: p.id, title: a.title, customer: a.customer, entity: p.entity,
      effectiveDate: p.effectiveDate, expiryDate: p.expiryDate, noticeDate: p.noticeDate,
      renewalRule: p.renewalRule, ownerId: a.ownerId,
      status: current?.id === p.id ? 'Active' : p.effectiveDate > today ? 'Upcoming' :
        p.expiryDate && p.expiryDate < today ? 'Expired' : 'Superseded',
      signedHash: file?.sha256 || null,
    };
  }));
}

export function prepareContract(b, actor, today) {
  check(b.confirmed === true && typeof b.base64 === 'string' && b.base64.length <= 13981016);
  const bytes = Buffer.from(b.base64, 'base64');
  check(bytes.length <= 10485760 && bytes.subarray(0,5).toString() === '%PDF-' &&
    hash(bytes) === b.sha256, 'Verify the exact signed PDF');
  const entity = text(b.entity,160);
  const a = createAgreement({title:b.title, customer:b.customer, entities:[entity]},actor);
  const effectiveDate = deadline(b.effectiveDate,0);
  check(b.openEnded === true ? !b.expiryDate && !b.noticeDays : Boolean(b.expiryDate), 'Confirm expiry');
  const expiryDate = b.openEnded === true ? null : deadline(b.expiryDate,0);
  check(!expiryDate || expiryDate >= effectiveDate, 'Expiry precedes start');
  const noticeDate = expiryDate ? deadline(expiryDate,b.noticeDays) : null;
  const approval = {id:randomUUID(),entity,effectiveDate,expiryDate,noticeDate,
    renewalRule:text(b.renewalRule,1000),versionId:b.sha256};
  a.approvals.push(approval);
  const jobs = [];
  if (noticeDate) {
    for (const days of [90,60,30,7,0]) {
      const due = deadline(noticeDate,days);
      if (due >= today || days === 0)
        jobs.push({type:'deadline',approvalId:approval.id,dueAt:due+'T01:00:00Z'});
    }
  }
  return {a,bytes,approval,jobs};
}
