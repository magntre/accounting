ALTER TABLE events DROP CONSTRAINT events_action_check,
  ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked', 'unlinked', 'disabled',
    'signed_in', 'signed_out', 'change_confirmed', 'refused', 'exported'));

ALTER TABLE employee_events ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY, ADD PRIMARY KEY (tenant_id, seq);
