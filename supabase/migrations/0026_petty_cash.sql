-- =====================================================================
-- Petty cash
--  * Director/CEO record cash withdrawn from the company and cash given
--    to staff (or returned by them). Only owners hand out cash.
--  * Every cash holder adds their own expenses (date, amount, paid to,
--    expense head, note, bill photo). Owners' own entries are approved
--    straight away; everyone else's wait for an owner to approve.
--  * Accounts see approved entries only, export them for Tally and mark
--    them as posted. Posted entries are locked.
-- =====================================================================

-- Petty-cash-only staff must not see jobs, items or stages.
create or replace function public.is_member() returns boolean
language sql stable as $$ select coalesce(public.my_role()::text <> 'petty_cash', false) $$;

-- Existing staff (e.g. a production manager) can also be given petty cash.
alter table profiles add column if not exists petty_cash boolean not null default false;

-- Who may open the Petty cash tab at all
create or replace function public.pc_access() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select active and (role::text in ('director','ceo','admin','accounts','petty_cash') or petty_cash)
                   from profiles where id = auth.uid()), false)
$$;
-- Who may see every holder's entries (approved or not): Director, CEO, Admin
create or replace function public.pc_all() returns boolean
language sql stable as $$ select public.is_mgmt() $$;
-- Accounts (and mgmt) see all approved entries
create or replace function public.pc_books() returns boolean
language sql stable as $$ select public.is_finance() $$;

create or replace function public.profile_name(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(full_name, ''), email, '') from profiles where id = p
$$;

-- ---------- Expense heads (mapped to Tally ledgers) --------------------
create table if not exists pc_heads (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  tally_ledger  text not null,
  sort          int  not null default 100,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
insert into pc_heads (name, tally_ledger, sort) values
  ('Hardware / stores',      'Stores & Spares',       10),
  ('Salary / wages',         'Salary & Wages',        20),
  ('Staff welfare / food',   'Staff Welfare',         30),
  ('Pooja / garland',        'Pooja Expenses',        40),
  ('Conveyance / travel',    'Conveyance',            50),
  ('Courier / postage',      'Postage & Courier',     60),
  ('Repairs & maintenance',  'Repairs & Maintenance', 70),
  ('Miscellaneous',          'Miscellaneous Expenses',90)
on conflict (name) do nothing;

-- ---------- Settings (one row) ------------------------------------------
create table if not exists pc_settings (
  id              boolean primary key default true check (id),
  low_cash_limit  numeric not null default 20000,
  cash_ledger     text not null default 'Cash'
);
insert into pc_settings (id) values (true) on conflict do nothing;

-- ---------- Cash withdrawn from the company -----------------------------
create table if not exists pc_withdrawals (
  id            uuid primary key default gen_random_uuid(),
  withdrawn_on  date not null default current_date,
  amount        numeric not null check (amount > 0),
  reference     text,                     -- cheque no / bank / ATM
  note          text,
  created_by    uuid default auth.uid() references profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);

-- ---------- Cash given to (or returned by) a holder ---------------------
create table if not exists pc_transfers (
  id           uuid primary key default gen_random_uuid(),
  holder_id    uuid not null references profiles(id),
  holder_name  text,
  kind         text not null default 'given' check (kind in ('given','returned')),
  given_on     date not null default current_date,
  amount       numeric not null check (amount > 0),
  note         text,
  created_by   uuid default auth.uid() references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

-- ---------- Expense entries ----------------------------------------------
create table if not exists pc_entries (
  id             uuid primary key default gen_random_uuid(),
  holder_id      uuid not null default auth.uid() references profiles(id),
  holder_name    text,
  spent_on       date not null default current_date,
  amount         numeric not null check (amount > 0),
  paid_to        text not null default '',
  head_id        uuid references pc_heads(id),
  note           text,
  bill_path      text,                     -- photo in storage bucket pc-bills
  status         text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_reason  text,
  decided_by     uuid references profiles(id) on delete set null,
  decided_by_name text,
  decided_at     timestamptz,
  posted         boolean not null default false,
  posted_at      timestamptz,
  posted_by_name text,
  created_by     uuid default auth.uid() references profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists pc_entries_holder on pc_entries (holder_id, spent_on);
create index if not exists pc_entries_status on pc_entries (status, posted);

-- Names, auto-approval and who-may-change-what (RLS can't compare old/new columns).
create or replace function public.pc_entry_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  owner boolean := public.is_owner();
  me uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if new.holder_id <> me and not owner then raise exception 'You can only add your own expenses'; end if;
    new.holder_name := public.profile_name(new.holder_id);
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

  -- posting in Tally: Accounts / mgmt, approved entries only
  if new.posted is distinct from old.posted then
    if not public.pc_books() then raise exception 'Only Accounts can mark entries as posted'; end if;
    if old.status <> 'approved' then raise exception 'Only approved entries can be posted'; end if;
    new.posted_at := case when new.posted then now() end;
    new.posted_by_name := case when new.posted then public.profile_name(me) end;
    -- nothing else changed: done
    if (new.spent_on, new.amount, new.paid_to, new.head_id, new.note, new.bill_path, new.status, new.reject_reason)
       is not distinct from (old.spent_on, old.amount, old.paid_to, old.head_id, old.note, old.bill_path, old.status, old.reject_reason) then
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

  if public.pc_books() and old.holder_id <> me then
    -- Accounts: only the posted flag
    if (new.spent_on, new.amount, new.paid_to, new.head_id, new.note, new.bill_path, new.status, new.reject_reason)
       is distinct from (old.spent_on, old.amount, old.paid_to, old.head_id, old.note, old.bill_path, old.status, old.reject_reason) then
      raise exception 'Accounts can only mark entries as posted';
    end if;
    return new;
  end if;

  -- the holder editing their own entry: only while not approved; any edit sends it back for approval
  if old.holder_id <> me then raise exception 'Not your entry'; end if;
  if old.status = 'approved' then raise exception 'Approved entries can''t be changed. Ask the Director.'; end if;
  if new.posted then raise exception 'Only Accounts can mark entries as posted'; end if;
  new.status := 'pending'; new.reject_reason := null;
  new.decided_by := null; new.decided_by_name := null; new.decided_at := null;
  return new;
end $$;
drop trigger if exists pc_entry_rules on pc_entries;
create trigger pc_entry_rules before insert or update on pc_entries
  for each row execute function public.pc_entry_rules();

create or replace function public.pc_transfer_name() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.holder_name := public.profile_name(new.holder_id); return new; end $$;
drop trigger if exists pc_transfer_name on pc_transfers;
create trigger pc_transfer_name before insert or update on pc_transfers
  for each row execute function public.pc_transfer_name();

-- ---------- Row-level security -----------------------------------------
alter table pc_heads       enable row level security;
alter table pc_settings    enable row level security;
alter table pc_withdrawals enable row level security;
alter table pc_transfers   enable row level security;
alter table pc_entries     enable row level security;

drop policy if exists pc_heads_read on pc_heads;
drop policy if exists pc_heads_write on pc_heads;
create policy pc_heads_read  on pc_heads for select using (public.pc_access());
create policy pc_heads_write on pc_heads for all using (public.is_mgmt()) with check (public.is_mgmt());

drop policy if exists pc_settings_read on pc_settings;
drop policy if exists pc_settings_write on pc_settings;
create policy pc_settings_read  on pc_settings for select using (public.pc_access());
create policy pc_settings_write on pc_settings for update using (public.is_owner()) with check (public.is_owner());

drop policy if exists pc_wd_read on pc_withdrawals;
drop policy if exists pc_wd_write on pc_withdrawals;
create policy pc_wd_read  on pc_withdrawals for select using (public.pc_books());
create policy pc_wd_write on pc_withdrawals for all using (public.is_owner()) with check (public.is_owner());

drop policy if exists pc_tr_read on pc_transfers;
drop policy if exists pc_tr_write on pc_transfers;
create policy pc_tr_read  on pc_transfers for select using (public.pc_books() or (holder_id = auth.uid() and public.pc_access()));
create policy pc_tr_write on pc_transfers for all using (public.is_owner()) with check (public.is_owner());

drop policy if exists pc_en_read on pc_entries;
drop policy if exists pc_en_insert on pc_entries;
drop policy if exists pc_en_update on pc_entries;
drop policy if exists pc_en_delete on pc_entries;
create policy pc_en_read on pc_entries for select using (
  public.pc_all() or (public.pc_books() and status = 'approved') or (holder_id = auth.uid() and public.pc_access()));
create policy pc_en_insert on pc_entries for insert with check (
  public.pc_access() and (holder_id = auth.uid() or public.is_owner()));
create policy pc_en_update on pc_entries for update using (
  public.is_owner() or (public.pc_books() and status = 'approved') or (holder_id = auth.uid() and public.pc_access() and status <> 'approved'))
  with check (public.pc_access());
create policy pc_en_delete on pc_entries for delete using (
  not posted and (public.is_owner() or (holder_id = auth.uid() and status <> 'approved')));

grant select, insert, update, delete on pc_heads, pc_settings, pc_withdrawals, pc_transfers, pc_entries to authenticated;

-- ---------- Balances ----------------------------------------------------
-- One row per cash holder. The Director/CEO's own cash ("the pool") is
-- withdrawals - cash given + cash returned - own spends; staff hold
-- given - returned - their spends. Only approved spends count; pending is shown apart.
-- Owners/Admin/Accounts see everyone; others see only themselves.
create or replace function public.pc_balances()
returns table (holder_id uuid, name text, role text, is_pool boolean, withdrawn numeric, given numeric, returned numeric,
               spent numeric, pending numeric, balance numeric, last_entry date)
language sql stable security definer set search_path = public as $$
  with people as (
    select p.id, coalesce(nullif(p.full_name,''), p.email, '') as name, p.role::text as role,
           p.role::text in ('director','ceo') as is_pool
    from profiles p
    where p.active and (p.role::text in ('director','ceo','petty_cash') or p.petty_cash
                        or exists (select 1 from pc_entries e where e.holder_id = p.id)
                        or exists (select 1 from pc_transfers t where t.holder_id = p.id))
  ),
  pool as (
    select coalesce((select sum(amount) from pc_withdrawals), 0) as withdrawn,
           coalesce((select sum(amount) from pc_transfers where kind = 'given'), 0) as given_out,
           coalesce((select sum(amount) from pc_transfers where kind = 'returned'), 0) as returned_in
  ),
  rows as (
    select x.id, x.name, x.role, x.is_pool,
      case when x.is_pool then (select withdrawn from pool) else 0 end as withdrawn,
      coalesce((select sum(amount) from pc_transfers t where t.holder_id = x.id and kind = 'given'), 0) as given,
      coalesce((select sum(amount) from pc_transfers t where t.holder_id = x.id and kind = 'returned'), 0) as returned,
      coalesce((select sum(amount) from pc_entries e where e.holder_id = x.id and status = 'approved'), 0) as spent,
      coalesce((select sum(amount) from pc_entries e where e.holder_id = x.id and status = 'pending'), 0) as pending,
      (select max(spent_on) from pc_entries e where e.holder_id = x.id) as last_entry
    from people x
  )
  select r.id, r.name, r.role, r.is_pool, r.withdrawn, r.given, r.returned, r.spent, r.pending,
    case when r.is_pool
      -- owners share one pool: show it once, on the first owner, so totals add up
      then case when r.id = (select id from rows where is_pool order by (role = 'director') desc, name limit 1)
                then (select withdrawn - given_out + returned_in from pool)
                     - coalesce((select sum(amount) from pc_entries e join profiles p on p.id = e.holder_id
                                 where e.status = 'approved' and p.role::text in ('director','ceo')), 0)
                else 0 end
      else r.given - r.returned - r.spent end,
    r.last_entry
  from rows r
  where public.pc_books() or (r.id = auth.uid() and public.pc_access())
  order by r.is_pool desc, r.name
$$;
grant execute on function public.pc_balances() to authenticated;
grant execute on function public.pc_access() to authenticated;
