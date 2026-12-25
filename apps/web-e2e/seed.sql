INSERT INTO books (tenant_id, ledger_id, country, home_currency, time_zone)
VALUES ('3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f', 'none', 'NZ', 'NZD', 'Pacific/Auckland');

INSERT INTO users (tenant_id, id, name)
VALUES ('3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f', '7a1f0d52-3b6c-4e8a-9c1d-2f4e6a8b0c1d', 'Robin Vale');

INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
VALUES ('3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f', 'b2c4d6e8-1a3b-4c5d-8e7f-9a0b1c2d3e4f',
  '7a1f0d52-3b6c-4e8a-9c1d-2f4e6a8b0c1d', 'test', 'https://provider:8443', 'robin');
