CREATE TABLE coding_supply_information (
  tenant_id uuid NOT NULL,
  match_id uuid NOT NULL,
  held_on date NOT NULL,
  PRIMARY KEY (tenant_id, match_id),
  FOREIGN KEY (tenant_id, match_id) REFERENCES bank_matches
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON coding_supply_information FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON coding_supply_information EXECUTE FUNCTION refuse_change();
ALTER TABLE coding_supply_information ENABLE ROW LEVEL SECURITY;
ALTER TABLE coding_supply_information FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON coding_supply_information
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON coding_supply_information TO accounting_server;
