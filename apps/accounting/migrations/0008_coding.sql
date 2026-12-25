ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check CHECK (kind IN ('opening', 'reversal', 'bank')) NOT VALID;

CREATE TABLE bank_matches (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  line_id uuid NOT NULL,
  line_version integer NOT NULL,
  posting_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, posting_id),
  FOREIGN KEY (tenant_id, line_id, line_version) REFERENCES bank_line_versions (tenant_id, line_id, number),
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings
);

CREATE UNIQUE INDEX bank_matches_live ON bank_matches (tenant_id, line_id) WHERE released_at IS NULL;
CREATE INDEX bank_matches_of_line ON bank_matches (tenant_id, line_id);

CREATE TABLE tax_rows (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  match_id uuid NOT NULL,
  registration_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  direction text NOT NULL CHECK (direction IN ('sale', 'purchase', 'none')),
  code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 50),
  reason text CHECK (char_length(reason) BETWEEN 1 AND 50),
  supply_info text CHECK (supply_info IN ('held', 'not_held', 'unknown')),
  currency text NOT NULL CHECK (char_length(currency) <= 16 AND currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  net bigint NOT NULL,
  tax bigint NOT NULL,
  gross bigint NOT NULL,
  home_net bigint NOT NULL,
  home_tax bigint NOT NULL,
  home_gross bigint NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, match_id, position),
  FOREIGN KEY (tenant_id, match_id) REFERENCES bank_matches,
  FOREIGN KEY (tenant_id, registration_id) REFERENCES tax_registrations,
  CHECK (gross = net + tax AND home_gross = home_net + home_tax)
);

CREATE TABLE tax_dues (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  tax_row_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  due_date date NOT NULL,
  kind text NOT NULL DEFAULT 'ordinary' CHECK (kind IN ('ordinary', 'adjustment')),
  net bigint NOT NULL,
  tax bigint NOT NULL,
  gross bigint NOT NULL,
  home_net bigint NOT NULL,
  home_tax bigint NOT NULL,
  home_gross bigint NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, tax_row_id) REFERENCES tax_rows,
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings,
  CHECK (gross = net + tax AND home_gross = home_net + home_tax)
);

CREATE INDEX tax_dues_of_posting ON tax_dues (tenant_id, posting_id);

CREATE FUNCTION release_match() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at' OR OLD.released_at IS NOT NULL
    OR NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = OLD.tenant_id AND (
      (p.id = OLD.posting_id AND p.state = 'refused')
      OR (p.reverses_posting_id = OLD.posting_id AND p.state = 'booked')))
  THEN
    RAISE EXCEPTION 'a match ends only when its posting is refused or its reversal is booked';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION end_match() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE bank_matches SET released_at = now() WHERE tenant_id = NEW.tenant_id AND released_at IS NULL
    AND posting_id = CASE NEW.state WHEN 'refused' THEN NEW.id ELSE NEW.reverses_posting_id END;
  RETURN NULL;
END
$$;

CREATE FUNCTION keep_coded_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.excluded_reason IS NOT NULL OR NEW.removed_at IS NOT NULL) AND EXISTS (SELECT FROM bank_matches m
    WHERE m.tenant_id = NEW.tenant_id AND m.line_id = NEW.id AND m.released_at IS NULL)
  THEN
    RAISE EXCEPTION 'a coded line is neither excluded nor removed';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER release BEFORE UPDATE ON bank_matches FOR EACH ROW EXECUTE FUNCTION release_match();
CREATE TRIGGER keep BEFORE DELETE ON bank_matches FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_matches EXECUTE FUNCTION refuse_change();
CREATE TRIGGER release AFTER UPDATE ON postings FOR EACH ROW WHEN (NEW.state IN ('refused', 'booked'))
  EXECUTE FUNCTION end_match();
CREATE TRIGGER coded BEFORE UPDATE ON bank_lines FOR EACH ROW EXECUTE FUNCTION keep_coded_line();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_rows FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON tax_rows EXECUTE FUNCTION refuse_change();
CREATE TRIGGER together BEFORE INSERT ON tax_dues FOR EACH ROW EXECUTE FUNCTION lines_with_their_posting();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_dues FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON tax_dues EXECUTE FUNCTION refuse_change();

ALTER TABLE bank_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_matches
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE tax_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tax_rows
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE tax_dues ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_dues FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tax_dues
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON bank_matches, tax_rows, tax_dues TO accounting_server;
GRANT UPDATE (released_at) ON bank_matches TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone')) NOT VALID;
