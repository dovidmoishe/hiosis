#!/bin/sh
# Generate a local CA and one server certificate; retain only the server key.
set -eu
umask 077
hostname=${1:?Usage: sh scripts/lan-certificate.sh hostname.local}
case "$hostname" in *[!A-Za-z0-9.-]*|.*|-*) exit 2;; *.local) ;; *) exit 2;; esac
directory="$(dirname "$0")/../.local/lan"
mkdir -p "$directory"
target="$directory/$hostname"
mkdir "$target" || { echo "Certificate directory already exists"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 90 -sha256 -subj "/CN=Immortalz LAN Test CA" -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' -addext 'keyUsage=critical,keyCertSign' -keyout "$tmp/ca.key" -out "$tmp/ca.pem" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$hostname" -keyout "$tmp/server.key" -out "$tmp/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:%s\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' "$hostname" > "$tmp/extensions"
openssl x509 -req -in "$tmp/server.csr" -CA "$tmp/ca.pem" -CAkey "$tmp/ca.key" -CAcreateserial -days 89 -sha256 -extfile "$tmp/extensions" -out "$tmp/server.pem"
openssl x509 -in "$tmp/ca.pem" -outform der -out "$target/Immortalz-LAN.cer"
cp "$tmp/server.key" "$tmp/server.pem" "$target/"
