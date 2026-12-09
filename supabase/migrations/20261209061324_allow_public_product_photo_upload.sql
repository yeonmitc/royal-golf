-- Anyone using the site's publishable/anon key may create or replace the two
-- generated WebP files for an existing product. Bucket MIME and 100 KB limits
-- were configured by 20261209060000_add_product_photo.sql.
-- This migration does not grant DELETE.

drop policy if exists "Admin Insert product-photos" on storage.objects;
drop policy if exists "Admin Update product-photos" on storage.objects;
drop policy if exists "Admin Delete product-photos" on storage.objects;
drop policy if exists "Public Read product-photos" on storage.objects;

create policy "Public select product photo uploads"
on storage.objects for select to anon, authenticated
using (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.products p
    where storage.objects.name in (p.code || '/detail.webp', p.code || '/thumb.webp')
  )
);

create policy "Public insert product photo uploads"
on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.products p
    where storage.objects.name in (p.code || '/detail.webp', p.code || '/thumb.webp')
  )
);

create policy "Public update product photo uploads"
on storage.objects for update to anon, authenticated
using (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.products p
    where storage.objects.name in (p.code || '/detail.webp', p.code || '/thumb.webp')
  )
)
with check (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.products p
    where storage.objects.name in (p.code || '/detail.webp', p.code || '/thumb.webp')
  )
);
