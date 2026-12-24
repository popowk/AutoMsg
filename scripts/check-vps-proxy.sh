#!/usr/bin/env bash
# Exercise the extracted ARM64 package and the actual Baota location block.
set -euo pipefail
work=$(mktemp -d)
host=
proxy=
finish() {
  if [[ -n "$proxy" ]]; then kill -TERM "$proxy" 2>/dev/null || true; wait "$proxy" || true; fi
  if [[ -n "$host" ]]; then kill -TERM "$host" 2>/dev/null || true; wait "$host" || true; fi
  rm -rf "$work"
}
trap finish EXIT
umask 077
tar -xzf "$1" -C "$work"
cd "$work"
origin=https://chat.example.test:18443
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=chat.example.test \
  -addext subjectAltName=DNS:chat.example.test -keyout key.pem -out cert.pem 2>/dev/null
cat > nginx.conf <<EOF
daemon off;
pid $work/nginx.pid;
error_log stderr;
events {}
http {
  access_log off;
  client_body_temp_path $work/body;
  proxy_temp_path $work/proxy;
  fastcgi_temp_path $work/fastcgi;
  scgi_temp_path $work/scgi;
  uwsgi_temp_path $work/uwsgi;
  server {
    listen 127.0.0.1:18443 ssl;
    server_name chat.example.test;
    ssl_certificate $work/cert.pem;
    ssl_certificate_key $work/key.pem;
    include $work/deploy/automsg-nginx.conf;
  }
}
EOF
nginx -t -p "$work/" -c "$work/nginx.conf" -e stderr
nginx -p "$work/" -c "$work/nginx.conf" -e stderr &
proxy=$!
printf %s 'example-test-only' | node scripts/vps-restore.cjs init "$work/live" "$origin"
start_service() {
  node scripts/lite-host.cjs --vps --managed --data-dir "$work/live/data" --key-file "$work/live/vault.key" --port 8765 >host.log &
  host=$!
  for i in {1..100}; do
    kill -0 "$host"
    if grep -q '^AutoMsg Lite: http://127.0.0.1:8765$' host.log; then return 0; fi
    sleep .1
  done
  return 1
}
request() {
  curl -fsS --noproxy '*' --max-time 10 --cacert cert.pem --resolve chat.example.test:18443:127.0.0.1 "$@"
}
start_service
request "$origin/api/auth" | jq -e '.configured and (.canSetup == false)'
request -H "Origin: $origin" -H 'Content-Type: application/json' --data '{"password":"example-test-only"}' -c cookies "$origin/api/login" | jq -e '.ok'
request -b cookies "$origin/api/auth" | jq -e '.authenticated and (.canMigrate == false)'
kill -KILL "$host"
wait "$host" || true
host=
start_service
request -b cookies "$origin/api/auth" | jq -e '.authenticated and (.user.role == "admin")'
echo 'Ubuntu HTTPS proxy login and crash recovery passed'
