CREATE FUNCTION current_tenant_id() RETURNS uuid LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF nullif(current_setting('app.tenant_id', true), '') IS NULL THEN
    RAISE EXCEPTION 'app.tenant_id is not set';
  END IF;
  RETURN current_setting('app.tenant_id')::uuid;
END
$$;

CREATE TABLE books (
  tenant_id uuid PRIMARY KEY,
  ledger_id text NOT NULL,
  country text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  home_currency text NOT NULL CHECK (char_length(home_currency) <= 16 AND home_currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  time_zone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9.-]{1,20}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100 AND name !~ '[[:cntrl:]]'),
  type text NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'income', 'expense')),
  role text CHECK (role = 'opening_balances'),
  ledger_account_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, role)
);

CREATE TABLE postings (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind = 'opening'),
  external_id text NOT NULL,
  posting_date date NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'booked', 'refused', 'conflicted')),
  entry_id text,
  refusal text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (state <> 'booked' OR entry_id IS NOT NULL),
  CHECK (state <> 'refused' OR entry_id IS NULL),
  UNIQUE (tenant_id, entry_id)
);

CREATE UNIQUE INDEX postings_live_external_id ON postings (tenant_id, external_id) WHERE state <> 'refused';

CREATE TABLE posting_lines (
  tenant_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  position integer NOT NULL,
  account_id uuid NOT NULL,
  side text NOT NULL CHECK (side IN ('debit', 'credit')),
  amount bigint NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (char_length(currency) <= 16 AND currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  PRIMARY KEY (tenant_id, posting_id, position),
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts
);

CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME;
END
$$;

CREATE FUNCTION keep_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.code, NEW.type, NEW.role, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.code, OLD.type, OLD.role, OLD.created_at)
    OR (OLD.ledger_account_id IS NOT NULL AND NEW.ledger_account_id IS DISTINCT FROM OLD.ledger_account_id)
  THEN
    RAISE EXCEPTION 'this part of an account never changes';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION settle_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'pending' OR NEW.state = 'pending'
    OR (NEW.tenant_id, NEW.id, NEW.kind, NEW.external_id, NEW.posting_date, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.kind, OLD.external_id, OLD.posting_date, OLD.created_at)
  THEN
    RAISE EXCEPTION 'only the outcome of a pending posting is written';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION lines_with_their_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM postings
    WHERE tenant_id = NEW.tenant_id AND id = NEW.posting_id AND created_at = transaction_timestamp() AND state = 'pending'
  ) THEN
    RAISE EXCEPTION 'lines are written with their posting';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER keep BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION keep_account();
CREATE TRIGGER settle BEFORE UPDATE ON postings FOR EACH ROW EXECUTE FUNCTION settle_posting();
CREATE TRIGGER keep BEFORE DELETE ON postings FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON postings EXECUTE FUNCTION refuse_change();
CREATE TRIGGER together BEFORE INSERT ON posting_lines FOR EACH ROW EXECUTE FUNCTION lines_with_their_posting();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON posting_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON posting_lines EXECUTE FUNCTION refuse_change();

ALTER TABLE books ENABLE ROW LEVEL SECURITY;
ALTER TABLE books FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON books
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON accounts
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE postings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON postings
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE posting_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE posting_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON posting_lines
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON books, accounts, posting_lines TO accounting_server;
GRANT UPDATE (name, ledger_account_id) ON accounts TO accounting_server;
GRANT SELECT ON postings TO accounting_server;
GRANT INSERT (tenant_id, id, kind, external_id, posting_date) ON postings TO accounting_server;
GRANT UPDATE (state, entry_id, refusal, updated_at) ON postings TO accounting_server;
