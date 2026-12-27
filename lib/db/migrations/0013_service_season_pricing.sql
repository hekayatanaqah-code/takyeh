-- Additive only: per-item season prices. NULL keeps the regular catalog prices.
ALTER TABLE service_seasons ADD COLUMN IF NOT EXISTS pricing JSONB;
