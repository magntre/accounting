\set migrator `cat /etc/magntre-postgres/migrator.password`
\set server `cat /etc/magntre-postgres/server.password`
CREATE ROLE magntre_migrator LOGIN PASSWORD :'migrator';
CREATE ROLE magntre_server LOGIN PASSWORD :'server';
CREATE DATABASE ledger TEMPLATE template0 OWNER magntre_migrator;
