-- Match the existing public upload scope: only generated photos belonging to
-- a product may be deleted through the site's publishable key.
-- The policy may already have been applied manually through the SQL Editor.
drop policy if exists "Public delete product photo uploads" on storage.objects;

create policy "Public delete product photo uploads"
on storage.objects for delete to anon, authenticated
using (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.products p
    where storage.objects.name in (p.code || '/detail.webp', p.code || '/thumb.webp')
  )
);
