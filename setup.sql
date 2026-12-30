-- الصق الملف كله في Supabase > SQL Editor ثم Run
create table public.items (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  col text not null,
  id text not null,
  data jsonb not null,
  primary key (user_id, col, id)
);
alter table public.items enable row level security;
create policy "own items" on public.items for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.items to authenticated;
alter publication supabase_realtime add table public.items;

insert into storage.buckets (id, name, public) values ('files', 'files', false);
create policy "own files" on storage.objects for all to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);
