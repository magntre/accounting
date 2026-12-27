ALTER TABLE tax_dues ADD COLUMN reduces_id uuid;
ALTER TABLE tax_dues ADD FOREIGN KEY (tenant_id, reduces_id) REFERENCES tax_dues NOT VALID;
CREATE INDEX tax_dues_reducing ON tax_dues (tenant_id, reduces_id) WHERE reduces_id IS NOT NULL;
