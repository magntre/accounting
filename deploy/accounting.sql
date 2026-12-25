SET log_min_duration_statement = -1;
\set migrator `cat /etc/magntre-postgres/accounting_migrator.password`
\set server `cat /etc/magntre-postgres/accounting_server.password`
SELECT format('CREATE ROLE accounting_migrator LOGIN PASSWORD %L', :'migrator')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'accounting_migrator') \gexec
SELECT format('CREATE ROLE accounting_server LOGIN PASSWORD %L', :'server')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'accounting_server') \gexec
SELECT 'CREATE DATABASE accounting TEMPLATE template0 OWNER accounting_migrator'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'accounting') \gexec
SELECT pg_reload_conf();
