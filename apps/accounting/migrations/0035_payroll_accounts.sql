CREATE TABLE payroll_accounts (
  tenant_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN (
    'wages',
    'employer_retirement',
    'tax_payable',
    'employer_contribution_tax_payable',
    'retirement_payable',
    'student_loan_payable',
    'child_support_payable',
    'other_deductions_payable',
    'net_pay_payable')),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  account_id uuid NOT NULL,
  set_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, role, seq),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON payroll_accounts FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON payroll_accounts EXECUTE FUNCTION refuse_change();

ALTER TABLE payroll_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON payroll_accounts
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON payroll_accounts TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set')) NOT VALID;
