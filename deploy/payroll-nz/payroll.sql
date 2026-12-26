SET log_min_duration_statement = -1;
\set migrator `cat /etc/magntre-postgres/migrator.password`
\set server `cat /etc/magntre-postgres/server.password`
SELECT format('CREATE ROLE payroll_nz_migrator LOGIN PASSWORD %L', :'migrator')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'payroll_nz_migrator') \gexec
SELECT format('CREATE ROLE payroll_nz_server LOGIN PASSWORD %L', :'server')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'payroll_nz_server') \gexec
SELECT 'CREATE DATABASE payroll_nz TEMPLATE template0 OWNER payroll_nz_migrator'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'payroll_nz') \gexec
