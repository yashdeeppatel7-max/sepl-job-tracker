-- Online advances, fix (2026-12-16):
--  * The Director/CEO can take an online advance themselves. In the online
--    ledger every person, owners included, has: advances received - returned
--    - approved expenses. (Before, owners were left out, so their own online
--    expenses were not deducted.)
--  * The Director had been added as a "no login" name to give himself an
--    advance. Those advances/expenses move onto his own login so they sit in
--    one ledger with his expenses, and the duplicate name is hidden.
do $$
declare d uuid; y uuid; nt int; ne int;
begin
  select id into d from profiles where role::text = 'director' and active
    and (full_name ilike 'yashdeep%' or email ilike 'yashdeep%') limit 1;
  for y in select id from pc_payees where name ilike 'yashdeep%' loop
    if d is not null then
      update pc_transfers set holder_id = d, holder_name = public.pc_holder_name(d) where holder_id = y;
      get diagnostics nt = row_count;
      update pc_entries   set holder_id = d, holder_name = public.pc_holder_name(d) where holder_id = y;
      get diagnostics ne = row_count;
      update pc_payees set active = false where id = y;
      raise notice 'Moved % advances and % expenses from the duplicate name onto the Director', nt, ne;
    else
      raise notice 'Director login not found: duplicate name left as it is';
    end if;
  end loop;
end $$;

drop function if exists public.pc_balances(text);
create function public.pc_balances(p_mode text default 'cash')
returns table (holder_id uuid, name text, role text, is_pool boolean, no_login boolean, withdrawn numeric, given numeric, returned numeric,
               spent numeric, pending numeric, balance numeric, last_entry date)
language sql stable security definer set search_path = public as $$
  with people as (
    select p.id, coalesce(nullif(p.full_name,''), p.email, '') as name, p.role::text as role,
           (p_mode = 'cash' and p.role::text in ('director','ceo')) as is_pool, false as no_login
    from profiles p
    where p.active and (p.role::text in ('director','ceo','petty_cash') or p.petty_cash
                        or exists (select 1 from pc_entries e where e.holder_id = p.id)
                        or exists (select 1 from pc_transfers t where t.holder_id = p.id))
    union all
    select y.id, y.name, null, false, true from pc_payees y
    where y.active or exists (select 1 from pc_transfers t where t.holder_id = y.id)
  ),
  pool as (
    select coalesce((select sum(amount) from pc_withdrawals where mode = p_mode), 0) as withdrawn,
           coalesce((select sum(amount) from pc_transfers where kind = 'given' and mode = p_mode), 0) as given_out,
           coalesce((select sum(amount) from pc_transfers where kind = 'returned' and mode = p_mode), 0) as returned_in
  ),
  rows as (
    select x.id, x.name, x.role, x.is_pool, x.no_login,
      case when x.is_pool then (select withdrawn from pool) else 0 end as withdrawn,
      coalesce((select sum(amount) from pc_transfers t where t.holder_id = x.id and kind = 'given' and mode = p_mode), 0) as given,
      coalesce((select sum(amount) from pc_transfers t where t.holder_id = x.id and kind = 'returned' and mode = p_mode), 0) as returned,
      coalesce((select sum(amount) from pc_entries e where e.holder_id = x.id and status = 'approved' and mode = p_mode), 0) as spent,
      coalesce((select sum(amount) from pc_entries e where e.holder_id = x.id and status = 'pending' and mode = p_mode), 0) as pending,
      (select max(spent_on) from pc_entries e where e.holder_id = x.id and mode = p_mode) as last_entry
    from people x
  )
  select r.id, r.name, r.role, r.is_pool, r.no_login, r.withdrawn, r.given, r.returned, r.spent, r.pending,
    case when r.is_pool
      then case when r.id = (select id from rows where is_pool order by (role = 'director') desc, name limit 1)
                then (select withdrawn - given_out + returned_in from pool)
                     - coalesce((select sum(amount) from pc_entries e join profiles p on p.id = e.holder_id
                                 where e.status = 'approved' and e.mode = p_mode and p.role::text in ('director','ceo')), 0)
                else 0 end
      else r.given - r.returned - r.spent end,
    r.last_entry
  from rows r
  where (public.pc_all() or (r.id = auth.uid() and public.pc_access()))
  order by r.is_pool desc, r.no_login, r.name
$$;
grant execute on function public.pc_balances(text) to authenticated;
