-- Run after the reviewed schema.sql import, before starting the native server.
-- Required by the application model, absent from the old source catalog.
ALTER TABLE external_services ADD COLUMN owner_id VARCHAR(191) NULL;
CREATE TABLE service_subcategories (
  id INT NOT NULL AUTO_INCREMENT,
  category_key VARCHAR(191) NOT NULL,
  label_ar VARCHAR(191) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY service_subcategories_category_label_unique (category_key, label_ar)
);
ALTER TABLE service_provider_submissions ADD COLUMN subcategory_id INT NULL,
  ADD CONSTRAINT service_provider_submissions_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES service_subcategories (id);
ALTER TABLE service_providers ADD COLUMN subcategory_id INT NULL,
  ADD CONSTRAINT service_providers_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES service_subcategories (id);
