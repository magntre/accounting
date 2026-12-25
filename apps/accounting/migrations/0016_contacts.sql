CREATE TABLE contacts (
  tenant_id uuid NOT NULL,
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 128),
  changed_at bigint NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  email text NOT NULL CHECK (char_length(email) <= 254),
  country text NOT NULL CHECK (country ~ '^([A-Z]{2})?$'),
  address_lines text[] NOT NULL CHECK (cardinality(address_lines) <= 6),
  tax_number text NOT NULL CHECK (char_length(tax_number) <= 30),
  PRIMARY KEY (tenant_id, source_id)
);

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON contacts
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON contacts TO accounting_server;
GRANT UPDATE (changed_at, name, email, country, address_lines, tax_number) ON contacts TO accounting_server;
