-- Daily summary email: work moved since the last email, POs ready for despatch (RFD),
-- and items despatched. No money. Returns one JSON object. Read-only. Dates are India time.
-- app.today can be set for testing (e.g. PGOPTIONS='-c app.today=2026-11-24').
with p as (
  select d as today,
         d - case when extract(isodow from d) = 1 then 2 else 1 end as since   -- Monday covers Sat + Sun
    from (select coalesce(nullif(current_setting('app.today', true), ''),
                          ((now() at time zone 'Asia/Kolkata')::date)::text)::date as d) x
),
ev as (
  select j.job_no, coalesce(c.code, '') as cust, li.line_no, li.description as item, li.qty,
         e.stage_code, s.label as stage, s.seq, e.status, coalesce(e.created_by_name, '') as by_name, e.created_at
    from stage_events e
    join line_items li on li.id = e.line_item_id
    join jobs j on j.id = li.job_id
    left join customers c on c.id = j.customer_id
    join stages s on s.code = e.stage_code, p
   where (e.created_at at time zone 'Asia/Kolkata')::date >= p.since
     and (e.created_at at time zone 'Asia/Kolkata')::date <  p.today
     and e.stage_code not in ('invoiced', 'documents_sent', 'payment_received')   -- accounts stages, not shown
),
-- latest move per item in the window
last_ev as (
  select distinct on (job_no, line_no) * from ev order by job_no, line_no, seq desc, created_at desc
),
moves as (
  select job_no, cust,
         json_agg(json_build_object('item', item, 'qty', qty, 'stage', stage, 'status', status, 'by', by_name)
                  order by line_no) as items,
         max(created_at) as at
    from last_ev where stage_code <> 'despatched'
   group by job_no, cust
),
desp as (
  select job_no, cust,
         json_agg(json_build_object('item', item, 'qty', qty, 'part', status = 'in_progress') order by line_no) as items
    from last_ev where stage_code = 'despatched'
   group by job_no, cust
),
-- POs whose status is RFD now, with the items still waiting to go
rfd as (
  select j.job_no, coalesce(c.code, '') as cust,
         json_agg(json_build_object('item', li.description, 'qty', li.qty,
                                    'part', li.current_stage = 'despatched' and li.current_status = 'in_progress')
                  order by li.line_no) as items,
         p.today - (max(coalesce(li.stage_updated_at, li.created_at)) at time zone 'Asia/Kolkata')::date as days
    from jobs j
    left join customers c on c.id = j.customer_id
    join line_items li on li.job_id = j.id, p
   where j.status = 'rfd'
     and not public.item_finished(li.current_stage, li.current_status)
     and coalesce(li.current_stage, '') not in ('item_cancelled', 'po_cancelled')
   group by j.id, c.code, p.today
)
select json_build_object(
  'today', (select today from p),
  'since', (select since from p),
  'moves', coalesce((select json_agg(json_build_object('job', job_no, 'cust', cust, 'items', items) order by at desc) from moves), '[]'),
  'rfd', coalesce((select json_agg(json_build_object('job', job_no, 'cust', cust, 'items', items, 'days', days) order by days desc, job_no) from rfd), '[]'),
  'despatches', coalesce((select json_agg(json_build_object('job', job_no, 'cust', cust, 'items', items) order by job_no) from desp), '[]')
);
