ALTER TABLE invoice_payments ADD COLUMN attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0);
ALTER TABLE invoice_payments DROP CONSTRAINT invoice_payments_pkey,
  ADD PRIMARY KEY (tenant_id, gateway, payment_id, attempt);
