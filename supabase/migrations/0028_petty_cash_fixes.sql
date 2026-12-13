-- Petty cash fixes (2026-12-13)
--  1. Only the Director/CEO see everyone's petty cash. Admin and everyone else
--     see only their own; Accounts also see approved bills (for Tally).
--  2. Anyone the Director gives cash to gets the Petty cash tab automatically.
--  3. People without a login (e.g. Bhagoji Patil) can get cash advances; the
--     Director enters their expenses.

-- 1. visibility
create or replace function public.pc_all() returns boolean
language sql stable as $$ select public.is_owner() $$;
create or replace function public.pc_books() returns boolean
language sql stable as $$ select coalesce(public.my_role()::text in ('director','ceo','accounts'), false) $$;

-- 3. people without a login
create table if not exists pc_payees (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table pc_payees enable row level security;
drop policy if exists pc_payees_read on pc_payees;
drop policy if exists pc_payees_write on pc_payees;
create policy pc_payees_read  on pc_payees for select using (public.pc_books());
create policy pc_payees_write on pc_payees for all using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on pc_payees to authenticated;
insert into pc_payees (name) values ('Bhagoji Patil') on conflict (name) do nothing;

-- holder_id may now be a staff member (profiles) or a person without a login (pc_payees)
alter table pc_transfers drop constraint if exists pc_transfers_holder_id_fkey;
alter table pc_entries   drop constraint if exists pc_entries_holder_id_fkey;

create or replace function public.pc_holder_name(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(full_name, ''), email, '') from profiles where id = p),
                  (select name from pc_payees where id = p))
$$;
create or replace function public.pc_holder_exists(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = p) or exists (select 1 from pc_payees where id = p)
$$;

create or replace function public.pc_transfer_name() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.pc_holder_exists(new.holder_id) then raise exception 'Unknown person'; end if;
  new.holder_name := public.pc_holder_name(new.holder_id);
  -- 2. whoever receives cash can open the Petty cash tab
  update profiles set petty_cash = true where id = new.holder_id and not petty_cash;
  return new;
end $$;

-- the entry trigger: use pc_holder_name so payees get their name
create or replace function public.pc_entry_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  owner boolean := public.is_owner();
  me uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if new.holder_id is distinct from me and not owner then raise exception 'You can only add your own expenses'; end if;
    if not public.pc_holder_exists(new.holder_id) then raise exception 'Unknown person'; end if;
    new.holder_name := public.pc_holder_name(new.holder_id);
    new.posted := false; new.posted_at := null; new.posted_by_name := null;
    if owner then   -- owners' entries need no approval
      new.status := 'approved'; new.decided_by := me; new.decided_by_name := public.profile_name(me); new.decided_at := now();
    else
      new.status := 'pending'; new.decided_by := null; new.decided_by_name := null; new.decided_at := null; new.reject_reason := null;
    end if;
    return new;
  end if;

  -- UPDATE
  if old.posted and not owner then raise exception 'This entry is already posted in Tally and is locked'; end if;
  new.holder_id := old.holder_id; new.holder_name := old.holder_name;
  new.created_by := old.created_by; new.created_at := old.created_at;
  new.updated_at := now();

  if new.posted is distinct from old.posted then
    if not public.pc_books() then raise exception 'Only Accounts can mark entries as posted'; end if;
    if old.status <> 'approved' then raise exception 'Only approved entries can be posted'; end if;
    new.posted_at := case when new.posted then now() end;
    new.posted_by_name := case when new.posted then public.profile_name(me) end;
    if (new.spent_on, new.amount, new.paid_to, new.bill_no, new.description, new.bill_path, new.status, new.reject_reason)
       is not distinct from (old.spent_on, old.amount, old.paid_to, old.bill_no, old.description, old.bill_path, old.status, old.reject_reason) then
      return new;
    end if;
  end if;

  if owner then
    if new.status is distinct from old.status then
      new.decided_by := me; new.decided_by_name := public.profile_name(me); new.decided_at := now();
      if new.status <> 'rejected' then new.reject_reason := null; end if;
      if new.status <> 'approved' and old.posted then raise exception 'Unpost it first'; end if;
    end if;
    return new;
  end if;

  if public.pc_books() and old.holder_id is distinct from me then
    if (new.spent_on, new.amount, new.paid_to, new.bill_no, new.description, new.bill_path, new.status, new.reject_reason)
       is distinct from (old.spent_on, old.amount, old.paid_to, old.bill_no, old.description, old.bill_path, old.status, old.reject_reason) then
      raise exception 'Accounts can only mark entries as posted';
    end if;
    return new;
  end if;

  if old.holder_id is distinct from me then raise exception 'Not your entry'; end if;
  if old.status = 'approved' then raise exception 'Approved entries can''t be changed. Ask the Director.'; end if;
  if new.posted then raise exception 'Only Accounts can mark entries as posted'; end if;
  new.status := 'pending'; new.reject_reason := null;
  new.decided_by := null; new.decided_by_name := null; new.decided_at := null;
  return new;
end $$;

-- 2. staff already given cash get the tab now
update profiles p set petty_cash = true
where not p.petty_cash and exists (select 1 from pc_transfers t where t.holder_id = p.id);

-- balances: add people without a login; only owners see everyone
drop function if exists public.pc_balances();
create function public.pc_balances()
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
    select coalesce((select sum(amount) from pc_withdrawals), 0) as withdrawn,
           coalesce((select sum(amount) from pc_transfers where kind = 'given'), 0) as given_out,
           coalesce((select sum(amount) from pc_transfers where kind = 'returned'), 0) as returned_in
  ),
  rows as (
    select x.id, x.name, x.role, x.is_pool, x.no_login,
      case when x.is_pool then (select withdrawn from pool) else 0 end as withdrawn,
      coalesce((select sum(amount) from pc_transfers t where t.holder_id = x.id and kind = 'given'), 0) as given,
      coalesce((select sum(amount) from pc_transfers t where t.holder_id = x.id and kind = 'returned'), 0) as returned,
      coalesce((select sum(amount) from pc_entries e where e.holder_id = x.id and status = 'approved'), 0) as spent,
      coalesce((select sum(amount) from pc_entries e where e.holder_id = x.id and status = 'pending'), 0) as pending,
      (select max(spent_on) from pc_entries e where e.holder_id = x.id) as last_entry
    from people x
  )
  select r.id, r.name, r.role, r.is_pool, r.no_login, r.withdrawn, r.given, r.returned, r.spent, r.pending,
    case when r.is_pool
      then case when r.id = (select id from rows where is_pool order by (role = 'director') desc, name limit 1)
                then (select withdrawn - given_out + returned_in from pool)
                     - coalesce((select sum(amount) from pc_entries e join profiles p on p.id = e.holder_id
                                 where e.status = 'approved' and p.role::text in ('director','ceo')), 0)
                else 0 end
      else r.given - r.returned - r.spent end,
    r.last_entry
  from rows r
  where public.pc_all() or (r.id = auth.uid() and public.pc_access())
  order by r.is_pool desc, r.no_login, r.name
$$;
grant execute on function public.pc_balances() to authenticated;
