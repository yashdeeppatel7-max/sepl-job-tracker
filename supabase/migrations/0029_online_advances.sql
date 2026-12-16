-- Online advances: a second ledger kept fully apart from petty cash.
-- Every withdrawal, cash/advance given and expense is either 'cash' (petty
-- cash) or 'online' (advance sent by bank/UPI). Balances are per ledger.
alter table pc_withdrawals add column if not exists mode text not null default 'cash' check (mode in ('cash','online'));
alter table pc_transfers   add column if not exists mode text not null default 'cash' check (mode in ('cash','online'));
alter table pc_entries     add column if not exists mode text not null default 'cash' check (mode in ('cash','online'));
create index if not exists pc_entries_mode on pc_entries (mode, status);

-- Accounts may not move an entry between ledgers; the holder may while it is not approved
create or replace function public.pc_entry_mode_lock() returns trigger
language plpgsql as $$
begin
  if new.mode is distinct from old.mode and not public.is_owner()
     and (old.status = 'approved' or old.holder_id is distinct from auth.uid()) then
    raise exception 'This entry can''t be moved to the other ledger';
  end if;
  return new;
end $$;
drop trigger if exists pc_entry_mode_lock on pc_entries;
create trigger pc_entry_mode_lock before update on pc_entries for each row execute function public.pc_entry_mode_lock();

drop function if exists public.pc_balances();
create function public.pc_balances(p_mode text default 'cash')
returns table (holder_id uuid, name text, role text, is_pool boolean, no_login boolean, withdrawn numeric, given numeric, returned numeric,
               spent numeric, pending numeric, balance numeric, last_entry date)
language sql stable security definer set search_path = public as $$
  with people as (
    select p.id, coalesce(nullif(p.full_name,''), p.email, '') as name, p.role::text as role,
           p.role::text in ('director','ceo') as is_pool, false as no_login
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
    -- online advances go straight from the bank to staff: no Director's main cash row
    and (p_mode = 'cash' or not r.is_pool)
  order by r.is_pool desc, r.no_login, r.name
$$;
grant execute on function public.pc_balances(text) to authenticated;
