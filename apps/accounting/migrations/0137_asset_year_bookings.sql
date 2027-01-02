CREATE TABLE asset_accounts (
  tenant_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('depreciation', 'boost', 'private', 'recovered', 'loss', 'gain')),
  version integer NOT NULL CHECK (version > 0),
  account_id uuid NOT NULL,
  set_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, purpose, version),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id)
);

CREATE TABLE asset_year_bookings (
  tenant_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  year_end date NOT NULL,
  depreciation bigint NOT NULL,
  boost bigint NOT NULL,
  private bigint NOT NULL,
  recovered bigint NOT NULL,
  loss bigint NOT NULL,
  gain bigint NOT NULL,
  asset bigint NOT NULL,
  accumulated bigint NOT NULL,
  asked jsonb NOT NULL,
  CHECK (depreciation + boost + private + recovered + loss + gain + asset + accumulated = 0),
  PRIMARY KEY (tenant_id, posting_id, asset_id),
  FOREIGN KEY (tenant_id, posting_id) REFERENCES journals (tenant_id, posting_id),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES fixed_assets
);

CREATE INDEX ON asset_year_bookings (tenant_id, asset_id, year_end);
CREATE INDEX asset_year_bookings_year ON asset_year_bookings (tenant_id, year_end);

CREATE TRIGGER keep BEFORE UPDATE ON asset_accounts FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON asset_accounts FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON asset_accounts EXECUTE FUNCTION refuse_change();
ALTER TABLE asset_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON asset_accounts
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON asset_accounts TO accounting_server;

CREATE TRIGGER keep BEFORE UPDATE ON asset_year_bookings FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON asset_year_bookings FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON asset_year_bookings EXECUTE FUNCTION refuse_change();
ALTER TABLE asset_year_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_year_bookings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON asset_year_bookings
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON asset_year_bookings TO accounting_server;
