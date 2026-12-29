ALTER TABLE invoice_drafts ADD COLUMN money_from date;
GRANT UPDATE (money_from) ON invoice_drafts TO accounting_server;
