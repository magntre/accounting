ALTER TABLE assistant_proposals ADD COLUMN other_line_id uuid;
ALTER TABLE assistant_proposals ADD CONSTRAINT assistant_proposals_other_line_fkey
  FOREIGN KEY (tenant_id, other_line_id) REFERENCES bank_lines NOT VALID;
ALTER TABLE assistant_proposals ADD CONSTRAINT assistant_proposals_other_line_check CHECK (other_line_id <> line_id) NOT VALID;
CREATE INDEX assistant_proposals_open_other ON assistant_proposals (tenant_id, other_line_id) WHERE posting_id IS NULL;
