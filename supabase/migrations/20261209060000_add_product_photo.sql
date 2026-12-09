-- ==================================================================================
-- 상품 사진 (Product Photo) 기능 추가
-- ==================================================================================
-- 1. products 테이블에 photo_path, photo_updated_at 컬럼 추가
-- 2. product-photos Storage 버킷 생성
-- 3. Storage: public URL read only. Upload/delete require a separate server-side admin path.
-- ==================================================================================

-- 1. products 테이블 컬럼 추가
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS photo_path text,
  ADD COLUMN IF NOT EXISTS photo_updated_at timestamptz;

-- photo_path 설명:
--   값이 있으면 사진이 등록된 상품, NULL이면 사진 없음
--   예: 'CK-TP-AC-WH-01/350x500.jpg'
--   폴더 구조: {product_code}/{filename}

-- 2. Storage 버킷 생성 (Supabase Dashboard 또는 아래 INSERT)
--    참고: storage.buckets 는 RLS가 적용된 테이블이므로 service_role 또는
--    Supabase SQL Editor에서 직접 실행해야 함
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-photos',
  'product-photos',
  true,                                    -- public 버킷 (읽기는 인증 불필요)
  102400,                                  -- 최대 파일 크기: 100KB
  ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 102400,
  allowed_mime_types = ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

-- Public bucket URLs can serve images without a SELECT policy. There is deliberately
-- no INSERT, UPDATE, or DELETE policy here. The current frontend sends the public
-- key as its bearer token and its admin login is local browser state, so Storage
-- cannot verify that login. A server-side admin path must be added before uploads
-- can be enabled safely. Do not replace this with a policy for all authenticated
-- users; authenticated does not mean this app's administrator.
