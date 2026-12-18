-- Daily update for WhatsApp (More -> Daily update for WhatsApp).
-- Same idea as the daily email (summaries/daily.sql): work moved since the last working day
-- (Monday covers Sat + Sun), items despatched, POs ready for despatch, plus every ongoing PO
-- grouped by the stage of its slowest item. No money: the message goes to the whole team.
-- Runs as the person asking (security invoker), so the normal role rules apply.
create or replace function public.daily_update(p_today date default null)
returns json
language sql stable security invoker set search_path = public as $$
with p as (
  select d as today,
         d - case when extract(isodow from d) = 1 then 2 else 1 end as since   -- Monday covers Sat + Sun
    from (select coalesce(p_today, (now() at time zone 'Asia/Kolkata')::date) as d) x
),
ev as (
  select j.job_no, coalesce(c.code, '') as cust, li.line_no, li.description as item, li.qty,
         e.stage_code, s.label as stage, s.seq, e.status, e.created_at
    from stage_events e
    join line_items li on li.id = e.line_item_id
    join jobs j on j.id = li.job_id
    left join customers c on c.id = j.customer_id
    join stages s on s.code = e.stage_code, p
   where (e.created_at at time zone 'Asia/Kolkata')::date >= p.since
     and (e.created_at at time zone 'Asia/Kolkata')::date <= p.today
     and e.stage_code not in ('invoiced', 'documents_sent', 'payment_received')   -- accounts stages, not shown
),
last_ev as (   -- latest move per item in the window
  select distinct on (job_no, line_no) * from ev order by job_no, line_no, seq desc, created_at desc
),
moves as (
  select job_no, cust,
         json_agg(json_build_object('item', item, 'qty', qty, 'stage', stage, 'status', status) order by line_no) as items,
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
rfd as (
  select o.job_no, coalesce(o.customer_code, '') as cust
    from job_overview o
   where o.status = 'rfd'
),
-- same rule as the "All ongoing POs" tab: open, started, not RFD
ongoing as (
  select o.job_no, coalesce(o.customer_code, '') as cust, o.slowest_stage_seq as seq,
         case when s.code = 'despatched' then 'Part despatched' else coalesce(s.label, 'Not started') end as stage
    from job_overview o
    left join stages s on s.seq = o.slowest_stage_seq
   where o.status not in ('completed', 'cancelled', 'rfd')
     and (o.slowest_stage_seq is not null or o.items_despatched > 0 or o.status = 'in_progress')
),
ongoing_by_stage as (
  select stage, min(coalesce(seq, 0)) as seq,
         json_agg(json_build_object('job', job_no, 'cust', cust) order by job_no) as jobs
    from ongoing group by stage
)
select json_build_object(
  'today', (select today from p),
  'since', (select since from p),
  'moves', coalesce((select json_agg(json_build_object('job', job_no, 'cust', cust, 'items', items) order by at desc) from moves), '[]'),
  'despatches', coalesce((select json_agg(json_build_object('job', job_no, 'cust', cust, 'items', items) order by job_no) from desp), '[]'),
  'rfd', coalesce((select json_agg(json_build_object('job', job_no, 'cust', cust) order by job_no) from rfd), '[]'),
  'ongoing_count', (select count(*) from ongoing),
  'ongoing', coalesce((select json_agg(json_build_object('stage', stage, 'jobs', jobs) order by seq) from ongoing_by_stage), '[]')
)
$$;

grant execute on function public.daily_update(date) to authenticated;
