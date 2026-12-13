-- Petty cash bill photos: private storage bucket "pc-bills".
-- Files live under <holder id>/<file>. The holder can upload and see their
-- own; Director/CEO/Admin and Accounts can see all.
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'No storage schema (test database): skipping bill photo bucket';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('pc-bills', 'pc-bills', false, 5242880, array['image/jpeg','image/png','image/webp','image/heic'])
  on conflict (id) do nothing;

  drop policy if exists pc_bills_read on storage.objects;
  drop policy if exists pc_bills_insert on storage.objects;
  drop policy if exists pc_bills_delete on storage.objects;
  create policy pc_bills_read on storage.objects for select to authenticated using (
    bucket_id = 'pc-bills' and (public.pc_books() or ((storage.foldername(name))[1] = auth.uid()::text and public.pc_access())));
  create policy pc_bills_insert on storage.objects for insert to authenticated with check (
    bucket_id = 'pc-bills' and public.pc_access() and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));
  create policy pc_bills_delete on storage.objects for delete to authenticated using (
    bucket_id = 'pc-bills' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));
end $$;
