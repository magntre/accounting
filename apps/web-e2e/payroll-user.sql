INSERT INTO users (tenant_id, id, name, role)
VALUES ('5c8d2e1f-4a7b-4c9d-9e1f-2a3b4c5d6e7f', '8b2e1f63-4c7d-4f9b-8d2e-3a5f7b9c1d2e', 'Robin Vale', 'owner');

INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
VALUES ('5c8d2e1f-4a7b-4c9d-9e1f-2a3b4c5d6e7f', 'c3d5e7f9-2b4c-4d6e-9f8a-0b1c2d3e4f5a',
  '8b2e1f63-4c7d-4f9b-8d2e-3a5f7b9c1d2e', 'test', 'https://provider:8443', 'robin');
