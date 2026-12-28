CREATE TABLE refused_dealt (
  tenant_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  again_posting_id uuid,
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  user_id uuid NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, posting_id),
  CHECK (num_nonnulls(again_posting_id, note) = 1),
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings,
  FOREIGN KEY (tenant_id, again_posting_id) REFERENCES postings,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON refused_dealt FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON refused_dealt EXECUTE FUNCTION refuse_change();

ALTER TABLE refused_dealt ENABLE ROW LEVEL SECURITY;
ALTER TABLE refused_dealt FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON refused_dealt
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON refused_dealt TO accounting_server;
