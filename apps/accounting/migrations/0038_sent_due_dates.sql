ALTER TABLE sent_invoices ADD COLUMN due_date date;
GRANT UPDATE (due_date) ON sent_invoices TO accounting_server;
