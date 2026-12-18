-- محراب: قاعدة البيانات السحابية (Supabase)
-- شغّل هذا الملف مرة واحدة من SQL Editor في مشروعك

-- القرّاء
create table if not exists public.reciters (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
create index if not exists reciters_user_idx on public.reciters(user_id);

-- التلاوات (البيانات الوصفية + إعدادات القص + مسارات الملفات داخل data)
create table if not exists public.recitations (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reciter_id text references public.reciters(id) on delete set null,
  data jsonb not null,
  created_at bigint not null,
  updated_at timestamptz not null default now()
);
create index if not exists recitations_user_idx on public.recitations(user_id);

-- صلاحيات الوصول: كل مستخدم يرى بياناته فقط
alter table public.reciters enable row level security;
alter table public.recitations enable row level security;

drop policy if exists "own reciters" on public.reciters;
create policy "own reciters" on public.reciters
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own recitations" on public.recitations;
create policy "own recitations" on public.recitations
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- تخزين الملفات: مجلد لكل مستخدم باسم معرّفه
insert into storage.buckets (id, name, public, file_size_limit)
values ('recitations', 'recitations', false, null)
on conflict (id) do nothing;

drop policy if exists "own files read" on storage.objects;
create policy "own files read" on storage.objects for select to authenticated
  using (bucket_id = 'recitations' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own files insert" on storage.objects;
create policy "own files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'recitations' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own files update" on storage.objects;
create policy "own files update" on storage.objects for update to authenticated
  using (bucket_id = 'recitations' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own files delete" on storage.objects;
create policy "own files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'recitations' and (storage.foldername(name))[1] = (select auth.uid())::text);
alter table public.reciters add column if not exists photo jsonb;
