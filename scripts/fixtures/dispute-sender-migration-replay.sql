-- Disposable migration verification only. This fixture supplies the existing
-- approved operational sender that the pending dispute migration must verify.
insert into public.email_sender_mailboxes(id,email_address,label,active,verification_state)
values('9e4d1521-dfb4-4231-bb51-41f0b97e291b','info@cosulich.com.hk',
  'Synthetic reviewed operational sender',true,'verified');
update public.email_sender_routes
set mailbox_id = '9e4d1521-dfb4-4231-bb51-41f0b97e291b'
where purpose_key = 'outstanding_invoice_reports';
