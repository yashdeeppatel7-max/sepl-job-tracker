-- Petty cash, 2026-12-18 (asked by the Director):
--  * Only the Director gives cash / online advances, withdraws, approves.
--    The "main cash" pool is the Director's alone. A CEO (or anyone else)
--    is an ordinary holder in petty cash: own cash in, own expenses out.
--    (Job/PO permissions are not changed.)
--  * A no-login name that has the same name as a login is merged into the
--    login (advances + expenses move over), and such duplicates can't be
--    added again.

create or replace function public.pc_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select active and role::text = 'director' from profiles where id = auth.uid()), false)
$$;
grant execute on function public.pc_owner() to authenticated;

create or replace function public.pc_all() returns boolean
language sql stable as $$ select public.pc_owner() $$;

drop policy if exists pc_settings_write on pc_settings;
create policy pc_settings_write on pc_settings for update using (public.pc_owner()) with check (public.pc_owner());
drop policy if exists pc_wd_write on pc_withdrawals;
create policy pc_wd_write on pc_withdrawals for all using (public.pc_owner()) with check (public.pc_owner());
drop policy if exists pc_tr_write on pc_transfers;
create policy pc_tr_write on pc_transfers for all using (public.pc_owner()) with check (public.pc_owner());
drop policy if exists pc_payees_write on pc_payees;
create policy pc_payees_write on pc_payees for all using (public.pc_owner()) with check (public.pc_owner());
drop policy if exists pc_en_insert on pc_entries;
create policy pc_en_insert on pc_entries for insert with check (
  public.pc_access() and (holder_id = auth.uid() or public.pc_owner()));
drop policy if exists pc_en_update on pc_entries;
create policy pc_en_update on pc_entries for update using (
  public.pc_owner() or (public.pc_books() and status = 'approved') or (holder_id = auth.uid() and public.pc_access() and status <> 'approved'));
drop policy if exists pc_en_delete on pc_entries;
create policy pc_en_delete on pc_entries for delete using (
  not posted and (public.pc_owner() or (holder_id = auth.uid() and status <> 'approved')));

create or replace function public.pc_entry_mode_lock() returns trigger
language plpgsql as $$
begin
  if new.mode is distinct from old.mode and not public.pc_owner()
     and (old.status = 'approved' or old.holder_id is distinct from auth.uid()) then
    raise exception 'This entry can''t be moved to the other ledger';
  end if;
  return new;
end $$;

create or replace function public.pc_entry_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  owner boolean := public.pc_owner();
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

do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  drop policy if exists pc_bills_insert on storage.objects;
  drop policy if exists pc_bills_delete on storage.objects;
  create policy pc_bills_insert on storage.objects for insert to authenticated with check (
    bucket_id = 'pc-bills' and public.pc_access() and ((storage.foldername(name))[1] = auth.uid()::text or public.pc_owner()));
  create policy pc_bills_delete on storage.objects for delete to authenticated using (
    bucket_id = 'pc-bills' and ((storage.foldername(name))[1] = auth.uid()::text or public.pc_owner()));
end $$;

-- Merge no-login names into the login with the same name
do $$
declare y record; p uuid; n int := 0; nt int; ne int;
begin
  for y in select id, name from pc_payees where active loop
    select id into p from profiles
      where active and lower(btrim(coalesce(full_name, ''))) = lower(btrim(y.name))
      order by id limit 1;
    if p is not null and (select count(*) from profiles where active and lower(btrim(coalesce(full_name, ''))) = lower(btrim(y.name))) = 1 then
      update pc_transfers set holder_id = p, holder_name = public.pc_holder_name(p) where holder_id = y.id;
      get diagnostics nt = row_count;
      update pc_entries set holder_id = p, holder_name = public.pc_holder_name(p) where holder_id = y.id;
      get diagnostics ne = row_count;
      update pc_payees set active = false where id = y.id;
      update profiles set petty_cash = true where id = p and nt > 0;
      n := n + 1;
      raise notice 'Merged a duplicate name: % advances, % expenses moved to the login', nt, ne;
    end if;
  end loop;
  raise notice 'Duplicate names merged: %', n;
end $$;

-- Don't allow a no-login name that matches a login
create or replace function public.pc_payee_unique() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active and exists (select 1 from profiles where active and lower(btrim(coalesce(full_name, ''))) = lower(btrim(new.name))) then
    raise exception '% already has a login. Pick the name from the list.', new.name;
  end if;
  if new.active and exists (select 1 from pc_payees where active and id <> new.id and lower(btrim(name)) = lower(btrim(new.name))) then
    raise exception '% is already in the list.', new.name;
  end if;
  return new;
end $$;
drop trigger if exists pc_payee_unique on pc_payees;
create trigger pc_payee_unique before insert or update on pc_payees for each row execute function public.pc_payee_unique();

-- Balances: only the Director is the main cash pool
drop function if exists public.pc_balances(text);
create function public.pc_balances(p_mode text default 'cash')
returns table (holder_id uuid, name text, role text, is_pool boolean, no_login boolean, withdrawn numeric, given numeric, returned numeric,
               spent numeric, pending numeric, balance numeric, last_entry date)
language sql stable security definer set search_path = public as $$
  with people as (
    select p.id, coalesce(nullif(p.full_name,''), p.email, '') as name, p.role::text as role,
           (p_mode = 'cash' and p.role::text = 'director') as is_pool, false as no_login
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
                                 where e.status = 'approved' and e.mode = p_mode and p.role::text = 'director'), 0)
                else 0 end
      else r.given - r.returned - r.spent end,
    r.last_entry
  from rows r
  where (public.pc_all() or (r.id = auth.uid() and public.pc_access()))
  order by r.is_pool desc, r.no_login, r.name
$$;
grant execute on function public.pc_balances(text) to authenticated;
