-- Run once in the Supabase SQL Editor.
-- Uses Supabase Auth users as the identity for marketplace profiles/listings.

create table if not exists public.marketplace_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  created_at timestamptz not null default now()
);

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.marketplace_profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  description text not null check (char_length(description) between 1 and 400),
  price integer not null check (price between 0 and 200000),
  category text not null check (category in ('Books', 'Electronics', 'Lab gear', 'Cycles', 'Hostel')),
  status text not null default 'available' check (status in ('available', 'sold')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists listings_available_newest_idx
  on public.listings (created_at desc) where status = 'available';
create index if not exists listings_seller_idx on public.listings (seller_id);

create table if not exists public.listing_images (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id) on delete cascade,
  storage_path text not null unique,
  sort_order smallint not null default 0 check (sort_order between 0 and 2),
  created_at timestamptz not null default now()
);

create or replace function public.create_marketplace_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.marketplace_profiles (id, display_name)
  values (
    new.id,
    left(coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'MSRIT student'
    ), 60)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists create_marketplace_profile_after_signup on auth.users;
create trigger create_marketplace_profile_after_signup
  after insert on auth.users
  for each row execute function public.create_marketplace_profile_for_new_user();

alter table public.marketplace_profiles enable row level security;
alter table public.listings enable row level security;
alter table public.listing_images enable row level security;

grant select, insert, update on public.marketplace_profiles to authenticated;
grant select, insert, update, delete on public.listings to authenticated;
grant select, insert, delete on public.listing_images to authenticated;

drop policy if exists "Signed-in students can read marketplace profiles" on public.marketplace_profiles;
create policy "Signed-in students can read marketplace profiles"
  on public.marketplace_profiles for select to authenticated using (true);

drop policy if exists "Students can create their own marketplace profile" on public.marketplace_profiles;
create policy "Students can create their own marketplace profile"
  on public.marketplace_profiles for insert to authenticated with check (id = (select auth.uid()));

drop policy if exists "Students can update their own marketplace profile" on public.marketplace_profiles;
create policy "Students can update their own marketplace profile"
  on public.marketplace_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "Signed-in students can browse listings" on public.listings;
create policy "Signed-in students can browse listings"
  on public.listings for select to authenticated using (true);

drop policy if exists "Students can create their own listings" on public.listings;
create policy "Students can create their own listings"
  on public.listings for insert to authenticated
  with check (seller_id = (select auth.uid()));

drop policy if exists "Students can update their own listings" on public.listings;
create policy "Students can update their own listings"
  on public.listings for update to authenticated
  using (seller_id = (select auth.uid())) with check (seller_id = (select auth.uid()));

drop policy if exists "Students can delete their own listings" on public.listings;
create policy "Students can delete their own listings"
  on public.listings for delete to authenticated using (seller_id = (select auth.uid()));

drop policy if exists "Signed-in students can browse listing images" on public.listing_images;
create policy "Signed-in students can browse listing images"
  on public.listing_images for select to authenticated using (true);

drop policy if exists "Listing owners can add images" on public.listing_images;
create policy "Listing owners can add images"
  on public.listing_images for insert to authenticated
  with check (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.seller_id = (select auth.uid())
  ) and storage_path like (select auth.uid())::text || '/%');

drop policy if exists "Listing owners can remove images" on public.listing_images;
create policy "Listing owners can remove images"
  on public.listing_images for delete to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.seller_id = (select auth.uid())
  ));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'listing-images', 'listing-images', false, 3145728,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Signed-in students can view listing photos" on storage.objects;
create policy "Signed-in students can view listing photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'listing-images');

drop policy if exists "Students can upload photos into their own folder" on storage.objects;
create policy "Students can upload photos into their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Students can update photos in their own folder" on storage.objects;
create policy "Students can update photos in their own folder"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Students can delete photos in their own folder" on storage.objects;
create policy "Students can delete photos in their own folder"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'listing-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Backfill display names for accounts that already exist in Supabase Auth.
insert into public.marketplace_profiles (id, display_name)
select
  u.id,
  left(coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'MSRIT student'
  ), 60)
from auth.users u
on conflict (id) do nothing;
