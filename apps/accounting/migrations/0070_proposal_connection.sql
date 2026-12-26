ALTER TABLE assistant_proposals NO FORCE ROW LEVEL SECURITY;
DELETE FROM assistant_proposals;
ALTER TABLE assistant_proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE assistant_proposals ADD COLUMN connection text NOT NULL;

ALTER TABLE events ADD COLUMN assistant_id uuid;
ALTER TABLE events ADD CONSTRAINT events_assistant_fkey
  FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistant_clients NOT VALID;
