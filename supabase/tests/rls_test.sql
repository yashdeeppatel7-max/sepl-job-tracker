-- Role-rule tests. Run with supabase/tests/run.sh (plain Postgres + auth stub).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- users, one per role (the trigger creates profiles; owner sets roles)
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001','dir@x', '{"full_name":"Director","role":"director"}'),
  ('00000000-0000-0000-0000-000000000002','ceo@x', '{"full_name":"CEO","role":"ceo"}'),
  ('00000000-0000-0000-0000-000000000003','adm@x', '{"full_name":"Admin","role":"admin"}'),
  ('00000000-0000-0000-0000-000000000004','acc@x', '{"full_name":"Accounts","role":"accounts"}'),
  ('00000000-0000-0000-0000-000000000005','pm@x',  '{"full_name":"Production","role":"production_manager"}'),
  ('00000000-0000-0000-0000-000000000006','new@x', '{"full_name":"Nobody"}');
update profiles set role = (select (raw_user_meta_data->>'role')::app_role from auth.users u where u.id = profiles.id);
-- sign-up metadata must not grant a role by itself
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000007','sneaky@x', '{"full_name":"Sneaky","role":"director"}');

create or replace function pg_temp.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false);
end $$;

create table pg_temp.results (name text, ok boolean);
grant all on pg_temp.results to authenticated;

-- ---------- Admin imports two jobs ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
set role authenticated;
select public.import_po_rows('[
 {"job_no":"23-1000","line_no":1,"customer":"RIL-JAM","customer_po_no":"MYB/240576617","po_date":"2023-03-27","delivery_date":"2023-08-04",
  "description":"STUB SHAFT;MOC:AISI 329","item_code":"2002341322","qty":3,"rate":50350,"basic_value":151050,"taxable_value":151050,
  "gst_pct":18,"gst_value":27189,"total_value":178239,"invoices":[{"no":"23/049","date":"2023-08-09"}],"status_text":""},
 {"job_no":"23-1000","line_no":2,"customer":"RIL-JAM","customer_po_no":"MYB/240576617","po_date":"2023-03-27","delivery_date":"2023-08-04",
  "description":"BOTTOM INTERMEDIATE SHAFT","item_code":"2002341323","qty":2,"rate":58500,"basic_value":117000,"taxable_value":117000,
  "gst_pct":18,"gst_value":21060,"total_value":138060,"invoices":[{"no":"23/051","date":"2023-08-12"},{"no":"23/059","date":"2023-08-26"}],"status_text":"COMPLETE ORDER DONE"},
 {"job_no":"25-1061","line_no":1,"customer":"INDORMA-NG","customer_po_no":"524816","po_date":"2025-12-31",
  "description":"PUMP SHAFT","item_code":"57-01-12-082","qty":1,"rate":213769.36,"basic_value":213769.36,"taxable_value":213769.36,"gst_pct":0,"total_value":213769.36}
]'::jsonb) \gset imp_
reset role;
insert into pg_temp.results values ('admin import created 2 jobs', (:'imp_import_po_rows'::jsonb->>'jobs_new')::int = 2);

-- re-import is idempotent
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"25-1061","line_no":1,"customer":"INDORMA-NG","description":"PUMP SHAFT","qty":2,"total_value":1}]'::jsonb) \gset re_
reset role;
insert into pg_temp.results values ('re-import updates, no duplicates',
  (:'re_import_po_rows'::jsonb->>'items_updated')::int = 1 and (select count(*) from line_items) = 3
  and (select qty from line_items li join jobs j on j.id=li.job_id where job_no='25-1061') = 2);
insert into pg_temp.results values ('import marked invoiced + despatched stages',
  (select current_stage from line_items where description='BOTTOM INTERMEDIATE SHAFT') = 'despatched'
  and (select current_stage from line_items where description like 'STUB%') = 'despatched');

-- ---------- Production manager ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pg_temp.results values ('PM sees jobs and items', (select count(*) from jobs) = 2 and (select count(*) from line_items) = 3);
insert into pg_temp.results values ('PM sees NO prices',    (select count(*) from line_item_prices) = 0);
insert into pg_temp.results values ('PM sees NO job values',(select count(*) from job_values) = 0);
insert into pg_temp.results values ('PM sees NO invoices',  (select count(*) from invoices) = 0 and (select count(*) from invoice_status) = 0);
insert into pg_temp.results values ('PM sees NO despatches',(select count(*) from despatches) = 0);
insert into pg_temp.results values ('PM sees NO finance notes', not exists (select 1 from line_item_prices where finance_notes is not null));
insert into pg_temp.results values ('PM sees NO vendor bills',(select count(*) from vendor_bills) = 0);
insert into stage_events (line_item_id, stage_code, status, mode)
  select id, 'rm_ordered', 'done', 'in_house' from line_items where description = 'PUMP SHAFT';
insert into stage_events (line_item_id, stage_code, status, mode)
  select id, 'final_lathe', 'in_progress', 'job_work' from line_items where description = 'PUMP SHAFT';
insert into pg_temp.results values ('PM can update production stage',
  (select current_stage||'/'||current_status from line_items where description = 'PUMP SHAFT') = 'final_lathe/in_progress');
do $$ begin
  insert into stage_events (line_item_id, stage_code) select id, 'payment_received' from line_items where description = 'PUMP SHAFT';
  insert into pg_temp.results values ('PM blocked from finance stage', false);
exception when insufficient_privilege then insert into pg_temp.results values ('PM blocked from finance stage', true);
end $$;
do $$ begin
  update jobs set customer_po_no = 'hacked';
  insert into pg_temp.results values ('PM cannot edit jobs', not exists (select 1 from jobs where customer_po_no='hacked'));
end $$;
do $$ begin
  perform public.import_po_rows('[]'::jsonb);
  insert into pg_temp.results values ('PM cannot import', false);
exception when insufficient_privilege then insert into pg_temp.results values ('PM cannot import', true);
end $$;
do $$ begin
  update profiles set role = 'director' where id = auth.uid();
  insert into pg_temp.results values ('PM cannot promote self', (select role from profiles where id = auth.uid()) = 'production_manager');
end $$;
reset role;

-- ---------- Accounts ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into pg_temp.results values ('Accounts sees prices', (select count(*) from line_item_prices) = 3);
insert into pg_temp.results values ('Accounts sees invoices', (select count(*) from invoice_status) = 3);
insert into payments (invoice_id, amount, reference) select id, 178239, 'UTR1' from invoices where invoice_no = '23/049';
insert into pg_temp.results values ('Accounts records payment -> paid',
  (select payment_status from invoice_status where invoice_no = '23/049') = 'paid');
insert into stage_events (line_item_id, stage_code) select id, 'payment_received' from line_items where description like 'STUB%';
insert into pg_temp.results values ('Accounts can mark payment stage', true);
do $$ begin
  insert into stage_events (line_item_id, stage_code) select id, 'final_lathe' from line_items where description like 'STUB%';
  insert into pg_temp.results values ('Accounts blocked from production stage', false);
exception when insufficient_privilege then insert into pg_temp.results values ('Accounts blocked from production stage', true);
end $$;
reset role;

-- Admin records a despatch; Accounts can see its status but not create one
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into despatches (job_id, vehicle_no, lr_no) select id, 'GJ06AB1234', 'LR55' from jobs where job_no='23-1000';
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into pg_temp.results values ('Accounts sees despatch status', (select count(*) from despatch_overview) = 1);
do $$ begin
  insert into despatches (job_id) select id from jobs limit 1;
  insert into pg_temp.results values ('Accounts cannot create despatch', false);
exception when insufficient_privilege then insert into pg_temp.results values ('Accounts cannot create despatch', true);
end $$;
reset role;

-- ---------- No role / owners ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000006'; set role authenticated;
insert into pg_temp.results values ('Sign-up cannot self-assign a role', (select role from profiles where full_name='Sneaky') is null);
insert into pg_temp.results values ('User without role sees nothing', (select count(*) from jobs) = 0 and (select count(*) from customers) = 0);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into pg_temp.results values ('Admin cannot assign roles', (select role from profiles where full_name='Nobody') is null);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002'; set role authenticated;
update profiles set role = 'accounts' where full_name = 'Nobody';
insert into pg_temp.results values ('CEO assigns roles', (select role from profiles where full_name='Nobody') = 'accounts');
insert into pg_temp.results values ('CEO sees everything',
  (select count(*) from line_item_prices) = 3 and (select count(*) from despatches) = 1 and (select count(*) from payments) = 1);
reset role;

-- anon sees nothing
set role anon;
do $$ begin
  perform count(*) from jobs;
  insert into pg_temp.results values ('Anonymous blocked', false);
exception when insufficient_privilege then null; end $$;
reset role;
insert into pg_temp.results select 'Anonymous blocked', true where not exists (select 1 from pg_temp.results where name='Anonymous blocked');

-- ---------- Cancellation stages ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[
 {"job_no":"26-2000","line_no":1,"customer":"GNFC","description":"CANCEL ME","qty":1},
 {"job_no":"26-2000","line_no":2,"customer":"GNFC","description":"KEEP ME","qty":1},
 {"job_no":"26-2001","line_no":1,"customer":"GNFC","description":"SHORT A","qty":1},
 {"job_no":"26-2001","line_no":2,"customer":"GNFC","description":"SHORT B","qty":1}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
do $$ begin
  insert into stage_events (line_item_id, stage_code) select id, 'item_cancelled' from line_items where description = 'CANCEL ME';
  insert into pg_temp.results values ('PM blocked from cancelling', false);
exception when insufficient_privilege then insert into pg_temp.results values ('PM blocked from cancelling', true);
end $$;
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into stage_events (line_item_id, stage_code, status) select id, 'item_cancelled', 'done' from line_items where description = 'CANCEL ME';
insert into stage_events (line_item_id, stage_code, status) select id, 'despatched', 'done' from line_items where description = 'KEEP ME';
insert into pg_temp.results values ('item cancelled + rest despatched = job completed',
  (select status from jobs where job_no = '26-2000') = 'completed'
  and (select item_count from job_overview where job_no = '26-2000') = 1);
insert into stage_events (line_item_id, stage_code, status, note) select id, 'po_cancelled', 'done', 'Short closed' from line_items where description = 'SHORT A';
insert into pg_temp.results values ('PO cancelled cancels every item and the job',
  (select status from jobs where job_no = '26-2001') = 'cancelled'
  and (select count(*) from line_items li join jobs j on j.id = li.job_id where j.job_no = '26-2001' and li.current_stage = 'po_cancelled') = 2);
reset role;

-- ---------- Part despatch from the sheet ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[
 {"job_no":"25-3000","line_no":1,"customer":"GNFC","description":"PART ONE","qty":2,"invoices":[{"no":"26/018","date":"2026-05-25"}],"status_text":"Complete"},
 {"job_no":"25-3000","line_no":2,"customer":"GNFC","description":"PART TWO","qty":2,"invoices":[{"no":"26/030","date":"2026-06-19"}],"status_text":"01 No. Pending"}]'::jsonb);
reset role;
insert into pg_temp.results values ('sheet "Pending" = part despatched, PO stays open',
  (select current_stage||'/'||current_status from line_items where description = 'PART TWO') = 'despatched/in_progress'
  and (select status from jobs where job_no = '25-3000') = 'in_progress'
  and (select items_despatched from job_overview where job_no = '25-3000') = 1);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[
 {"job_no":"25-3000","line_no":1,"customer":"GNFC","description":"PART ONE","qty":2,"invoices":[{"no":"26/018","date":"2026-05-25"}],"status_text":"Complete"},
 {"job_no":"25-3000","line_no":2,"customer":"GNFC","description":"PART TWO","qty":2,"invoices":[{"no":"26/030","date":"2026-06-19"}],"status_text":"Dsp-1_01 No. Pndng-01 No. Dsp-2 Completed"}]'::jsonb);
reset role;
insert into pg_temp.results values ('later "Completed" closes the PO',
  (select current_status from line_items where description = 'PART TWO') = 'done'
  and (select status from jobs where job_no = '25-3000') = 'completed');

-- ---------- Production incharge ----------
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000008','pi@x','{"full_name":"Incharge"}');
update profiles set role = 'production_incharge' where id = '00000000-0000-0000-0000-000000000008';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000008'; set role authenticated;
insert into pg_temp.results values ('Incharge sees items, NO prices or invoices',
  (select count(*) from line_items) > 0 and (select count(*) from line_item_prices) = 0 and (select count(*) from invoices) = 0);
insert into stage_events (line_item_id, stage_code, status) select id, 'rm_ordered', 'done' from line_items where description = 'KEEP ME';
insert into pg_temp.results values ('Incharge can update production stage', exists (select 1 from stage_events where created_by = '00000000-0000-0000-0000-000000000008'));
do $$ begin
  insert into stage_events (line_item_id, stage_code) select id, 'invoiced' from line_items where description = 'KEEP ME';
  insert into pg_temp.results values ('Incharge blocked from finance stage', false);
exception when insufficient_privilege then insert into pg_temp.results values ('Incharge blocked from finance stage', true);
end $$;
reset role;

-- ---------- Sheet cleared = undo ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-4000","line_no":1,"customer":"RIL-JAM","description":"UNDO ME","qty":1,"invoices":[{"no":"26/999","date":"2026-11-20"}]}]'::jsonb);
select public.import_po_rows('[{"job_no":"26-4000","line_no":1,"customer":"RIL-JAM","description":"UNDO ME","qty":1,"invoices":[]}]'::jsonb);
reset role;
insert into pg_temp.results values ('cleared invoice in sheet removes Excel stages + invoice',
  (select current_stage from line_items where description = 'UNDO ME') is null
  and not exists (select 1 from invoices where invoice_no = '26/999')
  and (select status from jobs where job_no = '26-4000') <> 'completed');
-- PM sees who made an update by someone else
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pg_temp.results values ('everyone sees updater names',
  exists (select 1 from stage_events where created_by_name = 'Incharge'));
reset role;

-- ---------- Rejected after despatch ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-5000","line_no":1,"customer":"GNFC","description":"REJECT ME","qty":1,"invoices":[{"no":"26/500","date":"2026-10-01"}],"status_text":"Complete"}]'::jsonb);
insert into stage_events (line_item_id, stage_code, status, note, happened_on)
  select id, 'rejected', 'done', 'Customer rejected: OD undersize', '2026-11-10' from line_items where description = 'REJECT ME';
select public.import_po_rows('[{"job_no":"26-5000","line_no":1,"customer":"GNFC","description":"REJECT ME","qty":1,"invoices":[{"no":"26/500","date":"2026-10-01"}],"status_text":"Complete"}]'::jsonb);
reset role;
insert into pg_temp.results values ('rejection restarts item and reopens PO, old sheet invoice ignored',
  (select current_stage from line_items where description = 'REJECT ME') = 'rejected'
  and (select status from jobs where job_no = '26-5000') = 'in_progress');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into stage_events (line_item_id, stage_code, status) select id, 'rm_ordered', 'done' from line_items where description = 'REJECT ME';
reset role;
insert into pg_temp.results values ('new cycle continues from RM ordered',
  (select current_stage from line_items where description = 'REJECT ME') = 'rm_ordered');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-5000","line_no":1,"customer":"GNFC","description":"REJECT ME","qty":1,"invoices":[{"no":"26/500","date":"2026-10-01"},{"no":"26/600","date":"2026-12-01"}],"status_text":"Complete"}]'::jsonb);
reset role;
insert into pg_temp.results values ('new invoice after rejection = despatched again',
  (select current_stage from line_items where description = 'REJECT ME') = 'despatched'
  and (select status from jobs where job_no = '26-5000') = 'completed'
  and (select count(*) from stage_events e join line_items li on li.id = e.line_item_id where li.description = 'REJECT ME') = 6);

-- ---------- Editing entries ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000008'; set role authenticated;
update stage_events set note = 'fixed by incharge' where created_by = '00000000-0000-0000-0000-000000000008';
update stage_events set note = 'hacked' where created_by = '00000000-0000-0000-0000-000000000005';
reset role;
insert into pg_temp.results values ('own update can be edited, stamped with editor',
  exists (select 1 from stage_events where note = 'fixed by incharge' and edited_by_name = 'Incharge' and created_by_name = 'Incharge'));
insert into pg_temp.results values ('someone else''s update cannot be edited', not exists (select 1 from stage_events where note = 'hacked'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
update stage_events set note = 'admin fix' where created_by = '00000000-0000-0000-0000-000000000005' and stage_code = 'rm_ordered';
reset role;
insert into pg_temp.results values ('admin can edit anyone''s update', exists (select 1 from stage_events where note = 'admin fix' and edited_by_name = 'Admin'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update invoices set invoice_no = '26/601' where invoice_no = '26/600';
reset role;
insert into pg_temp.results values ('accounts can correct an invoice no.', exists (select 1 from invoices where invoice_no = '26/601' and edited_by_name = 'Accounts'));

-- ---------- Representative tag ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into job_reps (job_id, rep) select id, 'C Anant & Co.' from jobs where job_no = '26-5000';
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into pg_temp.results values ('Accounts cannot see representative tags', (select count(*) from job_reps) = 0);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pg_temp.results values ('Production cannot see representative tags', (select count(*) from job_reps) = 0);
reset role;

-- ---------- Payments move items to Payment received ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-6000","line_no":1,"customer":"GNFC","description":"PAY A","qty":1,"invoices":[{"no":"26/700","date":"2026-11-01"}],"status_text":"Complete"},
  {"job_no":"26-6000","line_no":2,"customer":"GNFC","description":"PAY B","qty":1,"invoices":[{"no":"26/700","date":"2026-11-01"}],"status_text":"Complete"}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update invoices set amount = 1000 where invoice_no = '26/700';
insert into payments (invoice_id, amount, paid_on) select id, 400, '2026-11-15' from invoices where invoice_no = '26/700';
reset role;
insert into pg_temp.results values ('part payment = Part paid, fully despatched PO is completed',
  (select current_stage || '/' || current_status from line_items where description = 'PAY A') = 'payment_received/in_progress'
  and (select status from jobs where job_no = '26-6000') = 'completed'
  and exists (select 1 from stage_events where note = 'From payments' and created_by_name = 'Accounts'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into payments (invoice_id, amount, paid_on) select id, 600, '2026-11-20' from invoices where invoice_no = '26/700';
reset role;
insert into pg_temp.results values ('full payment = items Payment received, PO completed',
  (select count(*) from line_items where description like 'PAY _' and current_stage = 'payment_received' and current_status = 'done') = 2
  and (select status from jobs where job_no = '26-6000') = 'completed'
  and (select count(*) from stage_events e join line_items li on li.id = e.line_item_id where li.description like 'PAY _' and e.note = 'From payments') = 2
  and (select max(e.happened_on) from stage_events e join line_items li on li.id = e.line_item_id where li.description like 'PAY _' and e.note = 'From payments') = '2026-11-20');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
delete from payments where invoice_id = (select id from invoices where invoice_no = '26/700');
reset role;
insert into pg_temp.results values ('payments removed = back to Despatched',
  (select count(*) from line_items where description like 'PAY _' and current_stage = 'despatched') = 2
  and not exists (select 1 from stage_events e join line_items li on li.id = e.line_item_id where li.description like 'PAY _' and e.note = 'From payments'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update invoices set settled = true where invoice_no = '26/700';
reset role;
insert into pg_temp.results values ('invoice marked settled = items paid',
  (select count(*) from line_items where description like 'PAY _' and current_stage = 'payment_received' and current_status = 'done') = 2);

-- ---------- Invoice amount from the sheet even with a stale old invoice link ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-7000","line_no":1,"customer":"GNFC","description":"AMT ME","qty":1,"total_value":1293575,"invoices":[{"no":"25/999","date":"2026-03-01"}]}]'::jsonb);
update invoices set amount = null where invoice_no = '25/999';
insert into payments (invoice_id, amount, reference) select id, 5, 'old' from invoices where invoice_no = '25/999';
select public.import_po_rows('[{"job_no":"26-7000","line_no":1,"customer":"GNFC","description":"AMT ME","qty":1,"total_value":1293575,"invoices":[{"no":"26/054x","date":"2026-08-19"}]}]'::jsonb);
reset role;
insert into pg_temp.results values ('blank invoice amount filled from the sheet item value',
  (select amount from invoices where invoice_no = '26/054x') = 1293575);

-- ---------- Paid net of a credit note: PO outstanding zero = items Paid ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-8000","line_no":1,"customer":"GNFC","description":"NET A","qty":10,"invoices":[{"no":"26/811","date":"2026-05-01"},{"no":"26/812","date":"2026-06-01"}],"status_text":"Dsp-1 Pndng-09 Nos. Dsp-2_09 Nos. Completed"}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update invoices set amount = 1000 where invoice_no = '26/811';
update invoices set amount = 500 where invoice_no = '26/812';
insert into invoices (job_id, invoice_no, invoice_date, amount, is_credit_note) select id, 'CR-81', '2026-06-05', -200, true from jobs where job_no = '26-8000';
insert into payments (invoice_id, amount) select id, 1000 from invoices where invoice_no = '26/811';
insert into payments (invoice_id, amount) select id, 300 from invoices where invoice_no = '26/812';
reset role;
insert into pg_temp.results values ('paid net of credit note = item Paid and PO completed',
  (select current_stage || '/' || current_status from line_items where description = 'NET A') = 'payment_received/done'
  and (select status from jobs where job_no = '26-8000') = 'completed');

-- ---------- Credit note against an invoice settles it ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9000","line_no":1,"customer":"GNFC","description":"CN ITEM","qty":5,"invoices":[{"no":"26/951","date":"2026-08-05"},{"no":"26/958","date":"2026-08-24"}],"status_text":"Complete"}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update invoices set amount = 213344 where invoice_no = '26/951';
update invoices set amount = 53336 where invoice_no = '26/958';
insert into invoices (job_id, invoice_no, invoice_date, amount, is_credit_note, against_invoice_id)
  select job_id, 'CN-04', '2026-09-16', -213344, true, id from invoices where invoice_no = '26/951';
reset role;
insert into pg_temp.results values ('credit note against invoice = invoice paid off, other still unpaid',
  (select payment_status from invoice_status where invoice_no = '26/951') = 'paid'
  and (select credited_amount from invoice_status where invoice_no = '26/951') = 213344
  and (select payment_status from invoice_status where invoice_no = '26/958') = 'unpaid'
  and (select current_stage || '/' || current_status from line_items where description = 'CN ITEM') = 'payment_received/in_progress');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into invoices (job_id, invoice_no, invoice_date, amount, is_credit_note, against_invoice_id)
  select job_id, 'CN-05', '2026-09-16', -53336, true, id from invoices where invoice_no = '26/958';
reset role;
insert into pg_temp.results values ('both credited = item Paid',
  (select current_stage || '/' || current_status from line_items where description = 'CN ITEM') = 'payment_received/done');

-- ---------- Part despatched + part paid stays Part despatched, PO open ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9100","line_no":1,"customer":"GNFC","description":"PD PP","qty":5,"invoices":[{"no":"26/991","date":"2026-08-05"}],"status_text":"Dsp-1 Pending - 03 Nos"}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update invoices set amount = 1000 where invoice_no = '26/991';
insert into payments (invoice_id, amount) select id, 1000 from invoices where invoice_no = '26/991';
reset role;
insert into pg_temp.results values ('part despatched item stays Part despatched even when its invoice is paid',
  (select current_stage || '/' || current_status from line_items where description = 'PD PP') = 'despatched/in_progress'
  and (select status from jobs where job_no = '26-9100') = 'in_progress');

-- ---------- Ready for despatch (RFD) ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9200","line_no":1,"customer":"GNFC","description":"RFD A","qty":1},{"job_no":"26-9200","line_no":2,"customer":"GNFC","description":"RFD B","qty":1}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into stage_events (line_item_id, stage_code) select id, 'rfd' from line_items where description = 'RFD A';
reset role;
insert into pg_temp.results values ('one item RFD, other not = PO still in progress',
  (select status::text from jobs where job_no = '26-9200') = 'in_progress');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into stage_events (line_item_id, stage_code) select id, 'rfd' from line_items where description = 'RFD B';
reset role;
insert into pg_temp.results values ('all items RFD = PO RFD', (select status::text from jobs where job_no = '26-9200') = 'rfd');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into stage_events (line_item_id, stage_code) select id, 'despatched' from line_items where description = 'RFD A';
reset role;
insert into pg_temp.results values ('one despatched, other RFD = still RFD', (select status::text from jobs where job_no = '26-9200') = 'rfd');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into stage_events (line_item_id, stage_code) select id, 'despatched' from line_items where description = 'RFD B';
reset role;
insert into pg_temp.results values ('all despatched = Completed', (select status::text from jobs where job_no = '26-9200') = 'completed');


-- ---------- Item added after the others were despatched: PO goes back to Ongoing ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9300","line_no":1,"customer":"GNFC","description":"LATE A","qty":1,"invoices":[{"no":"26/930","date":"2026-09-01"}],"status_text":"Complete"},
                               {"job_no":"26-9300","line_no":2,"customer":"GNFC","description":"LATE B","qty":1}]'::jsonb);
reset role;
insert into pg_temp.results values ('last item not despatched = PO not Completed (import order)',
  (select status::text from jobs where job_no = '26-9300') <> 'completed');

-- ---------- One invoice on two POs: a payment shows Paid on both ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9400","line_no":1,"customer":"GNFC","description":"SHARED A","qty":1,"total_value":100,"invoices":[{"no":"26/940","date":"2026-09-01"}],"status_text":"Complete"},
                               {"job_no":"26-9401","line_no":1,"customer":"GNFC","description":"SHARED B","qty":1,"total_value":50,"invoices":[{"no":"26/940","date":"2026-09-01"}],"status_text":"Complete"}]'::jsonb);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into payments (invoice_id, amount) select id, amount from invoices where invoice_no = '26/940';
reset role;
insert into pg_temp.results values ('invoice on two POs, paid = both items Paid',
  (select count(*) from line_items where description like 'SHARED %' and current_stage = 'payment_received' and current_status = 'done') = 2);


-- ---------- "cancelled" written in the sheet's invoice column cancels the item ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9500","line_no":1,"customer":"GNFC","description":"CXL A","qty":1,"invoices":[{"no":"26/950","date":"2026-09-01"}],"status_text":"Complete"},
                               {"job_no":"26-9500","line_no":2,"customer":"GNFC","description":"CXL B","qty":1,"finance_notes":"Invoice cell: cancelled"},
                               {"job_no":"26-9501","line_no":1,"customer":"GNFC","description":"CXL C","qty":2,"finance_notes":"Status: email regreted sent | Invoice cell: cancelled"}]'::jsonb);
reset role;
insert into pg_temp.results values ('item cancelled in the sheet = Item cancelled, rest despatched = PO Completed',
  (select current_stage from line_items where description = 'CXL B') = 'item_cancelled'
  and (select status::text from jobs where job_no = '26-9500') = 'completed');
insert into pg_temp.results values ('only item cancelled in the sheet = PO Cancelled',
  (select status::text from jobs where job_no = '26-9501') = 'cancelled');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
select public.import_po_rows('[{"job_no":"26-9500","line_no":1,"customer":"GNFC","description":"CXL A","qty":1,"invoices":[{"no":"26/950","date":"2026-09-01"}],"status_text":"Complete"},
                               {"job_no":"26-9500","line_no":2,"customer":"GNFC","description":"CXL B","qty":1}]'::jsonb);
reset role;
insert into pg_temp.results values ('cancel word removed from the sheet = item open again, PO not Completed',
  (select current_stage from line_items where description = 'CXL B') is null
  and (select status::text from jobs where job_no = '26-9500') <> 'completed');

-- ---------- Sheet check ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
do $$ begin perform public.sheet_check(); raise exception 'no error'; exception when insufficient_privilege then null; end $$;
reset role;
insert into pg_temp.results values ('Production cannot run the sheet check', true);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pg_temp.results values ('Production cannot read the saved sheet rows', (select count(*) from sheet_rows) = 0);
reset role;
insert into pg_temp.results values ('sync saves the sheet rows', (select count(*) from sheet_rows where job_no = '26-9500') = 2);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
create temp table chk as select * from public.sheet_check();
reset role;
insert into pg_temp.results values ('sheet check: no Paid / PO status / stage problems',
  not exists (select 1 from chk where area in ('Payment','PO status','Stage') and job_no like '26-9%'));
-- break something on purpose: the check must notice
update jobs set status = 'completed' where job_no = '26-9300';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pg_temp.results values ('sheet check finds a PO wrongly shown Completed',
  exists (select 1 from public.sheet_check() where job_no = '26-9300' and area = 'PO status'));
reset role;


-- ---------- Finance check: a PO billed twice is caught ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into invoices (job_id, invoice_no, invoice_date, amount) select id, 'DUP-1', '2026-09-02', 500000 from jobs where job_no = '26-7000';
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pg_temp.results values ('finance check: PO invoiced above its value is listed',
  exists (select 1 from public.sheet_check() where job_no = '26-7000' and area = 'Finance' and problem like 'Invoices on this PO add up%'));
reset role;


-- ---------- Petty cash ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000018','pc@x', '{"full_name":"Ramesh"}');
update profiles set role = 'petty_cash' where id = '00000000-0000-0000-0000-000000000018';

-- Director withdraws 1,00,000 and gives Ramesh 15,000
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pc_withdrawals (withdrawn_on, amount, reference) values ('2026-12-01', 100000, 'CHQ 1');
insert into pc_transfers (holder_id, amount) values ('00000000-0000-0000-0000-000000000018', 15000);
insert into pc_entries (amount, paid_to, bill_no, description) values (2000, 'Garland shop', 'B-12', 'Garlands for pooja');
insert into pg_temp.results values ('PC: director own entry auto-approved',
  (select status from pc_entries where paid_to = 'Garland shop') = 'approved');
reset role;

-- Ramesh: no jobs, own entries only, starts pending
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000018'; set role authenticated;
insert into pg_temp.results values ('PC staff sees NO jobs/items/stages',
  (select count(*) from jobs) = 0 and (select count(*) from line_items) = 0 and (select count(*) from stages) = 0);
insert into pc_entries (amount, paid_to, bill_no, description) values (1200, 'Hardware store', '4471', 'Bolts and nuts');
insert into pc_entries (amount, paid_to, status) values (500, 'Tea stall', 'approved');
insert into pg_temp.results values ('PC staff entries start pending (cannot self-approve)',
  (select count(*) from pc_entries where status = 'pending') = 2 and (select count(*) from pc_entries) = 2);
insert into pg_temp.results values ('PC staff sees own balance only',
  (select count(*) from public.pc_balances()) = 1 and (select balance from public.pc_balances()) = 15000
  and (select pending from public.pc_balances()) = 1700);
insert into pg_temp.results values ('PC staff sees NO withdrawals', (select count(*) from pc_withdrawals) = 0);
do $$ begin
  begin insert into pc_transfers (holder_id, amount) values ('00000000-0000-0000-0000-000000000018', 99999);
        insert into pg_temp.results values ('PC staff cannot give self cash', false);
  exception when others then insert into pg_temp.results values ('PC staff cannot give self cash', true); end;
  begin insert into pc_entries (holder_id, amount) values ('00000000-0000-0000-0000-000000000001', 10);
        insert into pg_temp.results values ('PC staff cannot add entries for others', false);
  exception when others then insert into pg_temp.results values ('PC staff cannot add entries for others', true); end;
end $$;
reset role;

-- Accounts sees only approved
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into pg_temp.results values ('Accounts sees approved entries only', (select count(*) from pc_entries) = 1);
reset role;

-- Director approves the hardware entry, rejects the tea entry
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
update pc_entries set status = 'approved' where paid_to = 'Hardware store';
update pc_entries set status = 'rejected', reject_reason = 'No bill' where paid_to = 'Tea stall';
insert into pg_temp.results values ('PC balances after approval',
  (select balance from public.pc_balances() where holder_id = '00000000-0000-0000-0000-000000000018') = 13800
  and (select balance from public.pc_balances() where holder_id = '00000000-0000-0000-0000-000000000001') = 100000 - 15000 - 2000
  and (select sum(balance) from public.pc_balances()) = 100000 - 2000 - 1200);
reset role;

-- Ramesh can't change an approved entry; fixing a rejected one sends it back to pending
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000018'; set role authenticated;
update pc_entries set amount = 1 where paid_to = 'Hardware store';
insert into pg_temp.results values ('PC staff cannot edit approved entry', (select amount from pc_entries where paid_to = 'Hardware store') = 1200);
update pc_entries set description = 'Tea for TPI visit' where paid_to = 'Tea stall';
insert into pg_temp.results values ('PC rejected entry edited goes back to pending', (select status from pc_entries where paid_to = 'Tea stall') = 'pending');
reset role;

-- Accounts marks approved entries posted, but can't change amounts
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
update pc_entries set posted = true where status = 'approved';
do $$ begin
  begin update pc_entries set amount = 5 where paid_to = 'Hardware store';
        insert into pg_temp.results values ('Accounts cannot change amounts', false);
  exception when others then insert into pg_temp.results values ('Accounts cannot change amounts', true); end;
end $$;
insert into pg_temp.results values ('Accounts marked 2 posted', (select count(*) from pc_entries where posted and posted_by_name = 'Accounts') = 2);
reset role;

-- Production manager without petty cash flag sees nothing
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pg_temp.results values ('PM without petty cash sees no petty cash',
  (select count(*) from pc_entries) = 0 and (select count(*) from pc_settings) = 0 and (select count(*) from public.pc_balances()) = 0);
reset role;


-- ---------- Petty cash fixes (0028) ----------
-- Director gives cash to the production manager and to Bhagoji (no login), and records Bhagoji's expense
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pc_transfers (holder_id, amount) values ('00000000-0000-0000-0000-000000000005', 5000);
insert into pc_transfers (holder_id, amount) select id, 3000 from pc_payees where name = 'Bhagoji Patil';
insert into pc_entries (holder_id, amount, paid_to, description) select id, 700, 'Tyre shop', 'Puncture' from pc_payees where name = 'Bhagoji Patil';
insert into pg_temp.results values ('PC: no-login person gets cash, expense and balance',
  (select balance from public.pc_balances() where name = 'Bhagoji Patil') = 2300
  and (select holder_name from pc_entries where paid_to = 'Tyre shop') = 'Bhagoji Patil');
reset role;
insert into pg_temp.results values ('PC: staff given cash get the petty cash tab',
  (select petty_cash from profiles where id = '00000000-0000-0000-0000-000000000005'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pc_entries (amount, paid_to, description) values (100, 'Tea', 'Tea');
insert into pg_temp.results values ('PC: PM given cash sees only own entries and balance',
  (select count(*) from pc_entries) = 1 and (select count(*) from public.pc_balances()) = 1
  and (select balance from public.pc_balances()) = 5000);
reset role;
-- Admin sees only their own petty cash
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'; set role authenticated;
insert into pg_temp.results values ('PC: Admin sees no one else''s entries, balances or withdrawals',
  (select count(*) from pc_entries) = 0 and (select count(*) from public.pc_balances() where holder_id <> '00000000-0000-0000-0000-000000000003') = 0
  and (select count(*) from pc_withdrawals) = 0);
reset role;
-- Accounts: approved bills only, no balances
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004'; set role authenticated;
insert into pg_temp.results values ('PC: Accounts sees approved bills but no balances',
  (select count(*) from pc_entries where status <> 'approved') = 0 and (select count(*) from pc_entries) > 0
  and (select count(*) from public.pc_balances()) = 0);
reset role;


-- ---------- Online advances (0029) are a separate ledger ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pc_transfers (holder_id, amount, mode) values ('00000000-0000-0000-0000-000000000005', 8000, 'online');
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005'; set role authenticated;
insert into pc_entries (amount, paid_to, description, mode) values (1500, 'Online vendor', 'Spares', 'online');
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
update pc_entries set status = 'approved' where paid_to = 'Online vendor';
insert into pg_temp.results values ('PC: online advance has its own balance, cash untouched',
  (select balance from public.pc_balances('online') where holder_id = '00000000-0000-0000-0000-000000000005') = 6500
  and (select balance from public.pc_balances('cash') where holder_id = '00000000-0000-0000-0000-000000000005') = 5000
  and (select balance from public.pc_balances() where holder_id = '00000000-0000-0000-0000-000000000005') = 5000
  and not exists (select 1 from public.pc_balances('online') where is_pool));
reset role;


-- ---------- Online: the Director's own advance and expenses (0030) ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pc_transfers (holder_id, amount, mode) values ('00000000-0000-0000-0000-000000000001', 61589, 'online');
insert into pc_entries (amount, paid_to, description, mode) values (12598, 'Diesel & dinner', 'Fuel', 'online');
insert into pg_temp.results values ('PC online: Director advance 61589 - expense 12598 = 48991',
  (select balance from public.pc_balances('online') where holder_id = '00000000-0000-0000-0000-000000000001') = 48991);
reset role;

-- ---------- Only the Director gives cash; CEO is an ordinary holder (0031) ----------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; set role authenticated;
insert into pc_transfers (holder_id, amount) values ('00000000-0000-0000-0000-000000000002', 4000);
do $$ begin
  begin insert into pc_payees (name) values ('ceo');
        insert into pg_temp.results values ('PC: no-login name matching a login is refused', false);
  exception when others then insert into pg_temp.results values ('PC: no-login name matching a login is refused', true); end;
end $$;
insert into pg_temp.results values ('PC: CEO is not main cash, only the Director is',
  (select count(*) from public.pc_balances('cash') where is_pool) = 1
  and (select is_pool from public.pc_balances('cash') where holder_id = '00000000-0000-0000-0000-000000000001')
  and (select balance from public.pc_balances('cash') where holder_id = '00000000-0000-0000-0000-000000000002') = 4000
  and (select withdrawn from public.pc_balances('cash') where holder_id = '00000000-0000-0000-0000-000000000002') = 0);
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002'; set role authenticated;
do $$ begin
  begin insert into pc_transfers (holder_id, amount) values ('00000000-0000-0000-0000-000000000018', 500);
        insert into pg_temp.results values ('PC: CEO cannot give cash', false);
  exception when others then insert into pg_temp.results values ('PC: CEO cannot give cash', true); end;
end $$;
insert into pc_entries (amount, paid_to, description) values (300, 'Courier', 'Docs');
insert into pg_temp.results values ('PC: CEO entry needs approval and CEO sees only own balance',
  (select status from pc_entries where paid_to = 'Courier') = 'pending'
  and (select count(*) from public.pc_balances('cash')) = 1);
reset role;

-- ---------- Approval stages come first ----------
insert into pg_temp.results values ('QAP + Drawing Approved are the first two stages, recorded by production',
  (select array_agg(code order by seq) from (select code, seq from stages order by seq limit 2) x) = array['qap_approved','drawing_approved']
  and (select bool_and(owner = 'production') from stages where code in ('qap_approved','drawing_approved')));

select case when ok then 'PASS' else 'FAIL' end as result, name from pg_temp.results;
select count(*) filter (where not ok) > 0 as failed, count(*) filter (where not ok) as failures from pg_temp.results \gset
\if :failed
  \echo :failures test(s) FAILED
  select 1/0;
\else
  \echo ALL PASSED
\endif
