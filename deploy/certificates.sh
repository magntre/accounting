new_key() {
  new_key_file=$1
  shift
  openssl genpkey -quiet -algorithm ML-DSA-87 "$@" -out "$new_key_file.new"
  mv "$new_key_file.new" "$new_key_file"
}

self_sign() {
  openssl req -x509 -key "$1/$2.key" -days "$3" -subj "/CN=$2" \
    -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign -out "$1/$2.pem.new"
  mv "$1/$2.pem.new" "$1/$2.pem"
}

issue() {
  openssl req -new -key "$1" -subj "/CN=$6" -out "$3/request.csr"
  printf 'keyUsage=digitalSignature\nextendedKeyUsage=%s\nsubjectAltName=DNS:%s%s\n' "$5" "$6" "${also_named:+,DNS:$also_named}" > "$3/request.ext"
  openssl x509 -req -in "$3/request.csr" -CA "$3/$4.pem" -CAkey "$3/$4.key" -CAcreateserial \
    -days "$7" -extfile "$3/request.ext" -out "$2.new" 2> "$3/request.log" || {
    cat "$3/request.log" >&2
    exit 1
  }
  mv "$2.new" "$2"
  rm "$3/request.csr" "$3/request.ext" "$3/request.log"
}

new_secret() {
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > "$1.new"
  mv "$1.new" "$1"
}

digest() {
  value=$(printf %s "$(cat "$1")" | openssl dgst -sha384 -binary |
    openssl base64 -A | tr '+/' '-_' | tr -d '=\n')
  case $value in
    *[!A-Za-z0-9_-]* | '') echo "setup: the digest of $1 is not one" >&2; exit 1 ;;
  esac
  printf %s "$value"
}

authority() {
  [ -e "$authorities/$1.key" ] || {
    if [ -n "$(find "$bundle" -name "$1.pem")" ]; then
      echo "setup: the key of $1 is not here; bring the authorities back to issue what is missing" >&2
      exit 1
    fi
    new_key "$authorities/$1.key"
  }
  [ -e "$authorities/$1.pem" ] || self_sign "$authorities" "$1" 1095
}

trust() {
  [ -e "$2" ] && return
  authority "$1"
  cp "$authorities/$1.pem" "$2.new"
  mv "$2.new" "$2"
}

server_certificate() {
  host=$1 ca=$2 key=$3 certificate=$4
  shift 4
  [ -e "$certificate" ] && return
  authority "$ca"
  [ -e "$key" ] || new_key "$key" "$@"
  issue "$key" "$certificate" "$authorities" "$ca" serverAuth "$host" 397
}
