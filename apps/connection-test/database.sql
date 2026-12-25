CREATE ROLE magntre_migrator LOGIN;
CREATE ROLE magntre_server LOGIN;
CREATE DATABASE "ledger" TEMPLATE template0 OWNER magntre_migrator;
