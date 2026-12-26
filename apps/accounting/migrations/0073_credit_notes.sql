ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return', 'pay_run', 'journal', 'bill', 'credit')) NOT VALID;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn',
  'authenticator_code_issued', 'authenticator_enrolled', 'authenticator_replaced', 'authenticator_removed', 'authenticator_resealed',
  'file_added', 'file_attached', 'file_detached',
  'bill_drafted', 'bill_draft_changed', 'bill_draft_discarded',
  'assistant_allowed', 'assistant_cancelled', 'contact_added', 'contact_changed', 'assistant_withdrawn', 'bill_approved', 'assistant_reuse_seen', 'proposal_prepared', 'restored', 'proposal_confirmed', 'proposal_rejected', 'credit_noted')) NOT VALID;

CREATE TABLE credit_notes (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 50),
  credit_date date NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, id, document_id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents,
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings
);
CREATE INDEX credit_notes_of_document ON credit_notes (tenant_id, document_id);
CREATE INDEX credit_notes_of_posting ON credit_notes (tenant_id, posting_id);
CREATE INDEX credit_notes_by_number ON credit_notes (tenant_id, number);

CREATE TABLE credit_lines (
  tenant_id uuid NOT NULL,
  credit_id uuid NOT NULL,
  document_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  net bigint NOT NULL,
  tax bigint NOT NULL,
  gross bigint NOT NULL CHECK (gross > 0),
  PRIMARY KEY (tenant_id, credit_id, position),
  FOREIGN KEY (tenant_id, credit_id, document_id) REFERENCES credit_notes (tenant_id, id, document_id),
  FOREIGN KEY (tenant_id, document_id, position) REFERENCES document_lines,
  CHECK (gross = net + tax)
);
CREATE INDEX credit_lines_of_line ON credit_lines (tenant_id, document_id, position);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON credit_notes FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON credit_notes EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON credit_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON credit_lines EXECUTE FUNCTION refuse_change();

ALTER TABLE credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON credit_notes
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
ALTER TABLE credit_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON credit_lines
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON credit_notes, credit_lines TO accounting_server;

CREATE OR REPLACE FUNCTION settled_day(d documents) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN line.total - credit.amount = coalesce(paid.amount, 0) AND paid.unbooked IS NOT TRUE
    THEN greatest(d.document_date, paid.last, credit.last) END
  FROM (SELECT sum(gross) AS total FROM document_lines
    WHERE tenant_id = d.tenant_id AND document_id = d.id) line,
  (SELECT coalesce(sum(x.gross), 0) AS amount, max(n.credit_date) AS last FROM credit_notes n
    JOIN credit_lines x ON x.tenant_id = n.tenant_id AND x.credit_id = n.id
    JOIN postings q ON q.tenant_id = n.tenant_id AND q.id = n.posting_id AND q.state NOT IN ('refused', 'conflicted')
    WHERE n.tenant_id = d.tenant_id AND n.document_id = d.id) credit,
  (SELECT sum(amount) FILTER (WHERE undone IS NULL) AS amount,
      bool_or(NOT booked) FILTER (WHERE undone IS NULL) AS unbooked, max(greatest(day, undone)) AS last
    FROM (SELECT own.*, (SELECT min(r.posting_date) FROM postings r WHERE r.tenant_id = d.tenant_id
        AND r.reverses_posting_id = own.posting AND r.state = 'booked') AS undone
      FROM (
        SELECT a.amount, p.id AS posting, p.posting_date AS day, p.state <> 'conflicted' AS booked FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
          JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id AND p.state <> 'refused'
        UNION ALL
        SELECT i.amount, p.id, i.paid_on, p.state NOT IN ('refused', 'conflicted') FROM invoice_payments i
          JOIN postings p ON p.tenant_id = i.tenant_id AND p.id = i.posting_id
          WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id
      ) own) each) paid
$$;

CREATE OR REPLACE FUNCTION mark_posted() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed uuid[] := ARRAY[NEW.id, NEW.reverses_posting_id];
BEGIN
  PERFORM mark_settled(NEW.tenant_id, ARRAY(
    SELECT a.document_id FROM bank_matches m
      JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id
      WHERE m.tenant_id = NEW.tenant_id AND m.posting_id = ANY(changed)
    UNION SELECT document_id FROM invoice_payments WHERE tenant_id = NEW.tenant_id AND posting_id = ANY(changed)
    UNION SELECT document_id FROM credit_notes WHERE tenant_id = NEW.tenant_id AND posting_id = ANY(changed)));
  RETURN NULL;
END
$$;

CREATE TRIGGER mark AFTER INSERT ON credit_lines REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION mark_added();
