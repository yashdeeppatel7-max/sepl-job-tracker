-- Sheet "Completion status" text (e.g. "Pending - 04 Nos") for EVERY login, not just finance.
-- It used to live only in line_item_prices.finance_notes (finance-only, because the same
-- note also carries the invoice cell). Here we copy just the Status / Notes parts onto
-- line_items.sheet_status, which every member can read, and keep it in step on each sync.

alter table public.line_items add column if not exists sheet_status text;

create or replace function public.sheet_status_from_notes(p_notes text) returns text
language sql immutable as $$
  select nullif(array_to_string(array(
           select btrim(part)
             from unnest(string_to_array(coalesce(p_notes, ''), ' | ')) as part
            where btrim(part) ~* '^(Status|Notes):'
         ), ' | '), '')
$$;

create or replace function public.line_item_prices_sheet_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.line_items
     set sheet_status = public.sheet_status_from_notes(new.finance_notes)
   where id = new.line_item_id
     and sheet_status is distinct from public.sheet_status_from_notes(new.finance_notes);
  return new;
end $$;

drop trigger if exists line_item_prices_sheet_status on public.line_item_prices;
create trigger line_item_prices_sheet_status after insert or update of finance_notes on public.line_item_prices
  for each row execute function public.line_item_prices_sheet_status();

-- Fill it in for every PO already in the app.
update public.line_items li
   set sheet_status = public.sheet_status_from_notes(p.finance_notes)
  from public.line_item_prices p
 where p.line_item_id = li.id
   and li.sheet_status is distinct from public.sheet_status_from_notes(p.finance_notes);
