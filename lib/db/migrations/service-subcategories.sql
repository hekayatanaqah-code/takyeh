-- Additive and idempotent. Seeds a category only while it has no subcategories.
CREATE TABLE IF NOT EXISTS service_subcategories (
  id serial PRIMARY KEY,
  category_key text NOT NULL,
  label_ar text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS service_subcategories_category_label_unique ON service_subcategories (category_key, label_ar);
ALTER TABLE service_provider_submissions ADD COLUMN IF NOT EXISTS subcategory_id integer REFERENCES service_subcategories(id) ON DELETE RESTRICT;
ALTER TABLE service_providers ADD COLUMN IF NOT EXISTS subcategory_id integer REFERENCES service_subcategories(id) ON DELETE RESTRICT;

INSERT INTO service_subcategories (category_key, label_ar, sort_order)
SELECT c.key, v.label, v.position
FROM service_categories c
JOIN (VALUES
  ('ضيافة', 'تجهيز بوفيهات', 1),
  ('ضيافة', 'عربات قهوة ومشروبات', 2),
  ('ضيافة', 'ضيافة قهوة وشاي ومباشرات', 3),
  ('ضيافة', 'تمور وحلويات ضيافة', 4),
  ('العاب اطفال', 'نطيطات وزحاليق هوائية', 1),
  ('العاب اطفال', 'ملاعب صابونية وألعاب مائية', 2),
  ('العاب اطفال', 'تفعيل أطفال وشخصيات', 3)
) AS v(category, label, position) ON translate(btrim(c.label_ar), 'أإآ', 'ااا') = v.category
WHERE NOT EXISTS (SELECT 1 FROM service_subcategories s WHERE s.category_key = c.key);
