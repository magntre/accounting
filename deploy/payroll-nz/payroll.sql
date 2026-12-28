SET log_min_duration_statement = -1;
\set migrator `cat /etc/magntre-postgres/migrator.password`
\set server `cat /etc/magntre-postgres/server.password`
\set sender `cat /etc/magntre-postgres/sender.password`
SELECT format('CREATE ROLE payroll_nz_migrator LOGIN PASSWORD %L', :'migrator')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'payroll_nz_migrator') \gexec
SELECT format('CREATE ROLE payroll_nz_server LOGIN PASSWORD %L', :'server')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'payroll_nz_server') \gexec
SELECT format('CREATE ROLE payroll_nz_sender LOGIN PASSWORD %L', :'sender')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'payroll_nz_sender') \gexec
SELECT 'CREATE DATABASE payroll_nz TEMPLATE template0 OWNER payroll_nz_migrator'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'payroll_nz') \gexec
SELECT pg_reload_conf();
