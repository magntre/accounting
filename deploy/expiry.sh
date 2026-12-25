set -eu

bundle=${BUNDLE:-/bundle}
attention=0

needs_attention() {
  echo "check: $1" >&2
  attention=1
}

certificates=$(find "$bundle" -path "$bundle/ca" -prune -o -type f -name '*.pem' -print) ||
  needs_attention "not every directory of the installation can be searched"
[ -n "$certificates" ] || needs_attention "no certificate found"
while IFS= read -r certificate; do
  [ -n "$certificate" ] || continue
  openssl x509 -in "$certificate" -noout -checkend $((30 * 86400)) > /dev/null 2>&1 && continue
  if ! end=$(openssl x509 -in "$certificate" -noout -enddate 2> /dev/null); then
    problem="cannot be read"
  elif openssl x509 -in "$certificate" -noout -checkend 0 > /dev/null 2>&1; then
    problem="expires within 30 days, $end"
  else
    problem="has expired, $end"
  fi
  needs_attention "${certificate#"$bundle"/} $problem"
done <<LIST
$certificates
LIST
exit "$attention"
