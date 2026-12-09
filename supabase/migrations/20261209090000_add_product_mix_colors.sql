-- Available sale colors for a product whose code uses the Mix color.
-- Existing products keep an empty list until configured in Product Detail.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS mix_colors text[] NOT NULL DEFAULT ARRAY[]::text[];
