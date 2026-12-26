set -eu
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -days 2 -subj /CN=pages \
  -addext subjectAltName=DNS:pages,DNS:accounting,DNS:provider,DNS:payroll -keyout /keys/pages.key -out /certificates/pages.pem
chmod 644 /keys/pages.key
printf test-secret > /certificates/client-secret
exec node apps/web-e2e/src/pages.ts
