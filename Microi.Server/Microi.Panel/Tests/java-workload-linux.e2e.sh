#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

bundle="${1:?expected an owned pilot bundle path}"
test -f "$bundle"
scratch="$(mktemp -d /var/tmp/microi-java-e2e.XXXXXXXX)"
nonce="$(basename "$scratch" | cut -d. -f2 | tr '[:upper:]' '[:lower:]')"
controller="microi-java-e2e-$nonce"
tenant="hongdi-dev"
service="java-demo-$nonce"
network="microi-java-net-$nonce"
network_id=""
controller_id=""
traffic_pid=""

cleanup() {
  local checked
  if [[ -n "$traffic_pid" ]]; then kill "$traffic_pid" 2>/dev/null || true; wait "$traffic_pid" 2>/dev/null || true; fi
  checked="$(docker ps -aq --filter "label=io.microi.panel.java.tenant=$tenant" --filter "label=io.microi.panel.java.application=$service")"
  while IFS= read -r candidate_id; do
    [[ "$candidate_id" =~ ^[0-9a-f]{12,64}$ ]] || continue
    docker rm -f "$candidate_id" >/dev/null
  done <<< "$checked"
  if [[ -n "$controller_id" ]]; then docker rm -f "$controller_id" >/dev/null; fi
  if [[ -n "$network_id" ]]; then docker network rm "$network_id" >/dev/null; fi
  case "$scratch" in /var/tmp/microi-java-e2e.*) rm -r -- "$scratch";; esac
}
trap cleanup EXIT
trap 'printf "Java workload fixture failed at line %s\n" "$LINENO" >&2' ERR

mkdir "$scratch/payload" "$scratch/data" "$scratch/data/managed-java"
tar -xzf "$bundle" -C "$scratch/payload"
test -f "$scratch/payload/panel/Microi.Panel.dll"
test -f "$scratch/payload/java-1.0.0.jar"
test -f "$scratch/payload/java-1.0.1.jar"

# 试点仅使用面板、独立内网和回环入口，不加入业务 API 或数据库网络。
panel_runtime="mcr.microsoft.com/dotnet/aspnet:10.0"
java_runtime="eclipse-temurin:21-jre"
docker image inspect "$panel_runtime" >/dev/null 2>&1 || docker pull "$panel_runtime" >/dev/null
docker image inspect "$java_runtime" >/dev/null 2>&1 || docker pull "$java_runtime" >/dev/null
runtime_digest="$(docker image inspect "$java_runtime" --format '{{index .RepoDigests 0}}')"

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$scratch/key.pem" -out "$scratch/cert.pem" 2>/dev/null
export PILOT_PFX_PASSWORD="$(openssl rand -hex 16)"
printf '%s' "$PILOT_PFX_PASSWORD" >"$scratch/tls-password"
openssl pkcs12 -export -inkey "$scratch/key.pem" -in "$scratch/cert.pem" -out "$scratch/tls.pfx" -passout env:PILOT_PFX_PASSWORD
unset PILOT_PFX_PASSWORD

publisher="$(openssl rand -hex 32)"
caller="$(openssl rand -hex 32)"
publisher_hash="$(printf '%s' "$publisher" | sha256sum | cut -d' ' -f1)"
caller_hash="$(printf '%s' "$caller" | sha256sum | cut -d' ' -f1)"
network_id="$(docker network create --internal --label "io.microi.panel.java.scope=$tenant:$service" "$network")"
cat >"$scratch/data/managed-java/$tenant.$service.json" <<EOF
{"tenant":"$tenant","appKey":"$service","publisherKeySha256":"$publisher_hash","callerKeySha256":"$caller_hash","runtimeImage":"$runtime_digest","networkId":"$network_id","hostDataDirectory":"$scratch/data","controllerContainer":"$controller","operations":{"ping":{"method":"GET","path":"/ping","queryKeys":[]},"sum":{"method":"GET","path":"/sum","queryKeys":["a","b"]},"echo":{"method":"GET","path":"/echo","queryKeys":["text"]}}}
EOF
cat >"$scratch/panel.env" <<EOF
OPS_ADMIN_USERNAME=fixture
OPS_ADMIN_PASSWORD=$(openssl rand -hex 20)
OPS_PUBLIC_URL=https://127.0.0.1
OPS_TLS_CERTIFICATE_FILE=/fixture/tls.pfx
OPS_TLS_PASSWORD_FILE=/fixture/tls-password
EOF
controller_id="$(docker run -d --name "$controller" --label com.centurylinklabs.watchtower.enable=false \
  --env-file "$scratch/panel.env" --memory 384m --cpus 1 -p 127.0.0.1::8443 \
  -v /var/run/docker.sock:/var/run/docker.sock -v "$scratch/data:/microi/ops/data" \
  -v "$scratch/payload/panel:/app:ro" -v "$scratch/tls.pfx:/fixture/tls.pfx:ro" \
  -v "$scratch/tls-password:/fixture/tls-password:ro" -w /app "$panel_runtime" dotnet Microi.Panel.dll)"
docker network connect "$network_id" "$controller_id"
address="$(docker port "$controller_id" 8443/tcp)"
base="https://$address/java-workload/v1/$tenant/$service"

for attempt in $(seq 1 30); do
  if curl -fsS --cacert "$scratch/cert.pem" "https://$address/health" >/dev/null 2>&1; then break; fi
  if [[ "$attempt" = 30 ]]; then docker logs "$controller_id" --tail 25 >&2; exit 1; fi
  sleep 1
done

request() { curl --silent --show-error --cacert "$scratch/cert.pem" --max-time 65 "$@"; }
invoke() { request --fail -H "Authorization: Bearer $caller" "$base/invoke/$1"; }
read_status() { request --fail -H "Authorization: Bearer $publisher" "$base/status"; }
publish() {
  local version="$1" generation="$2" request_id="$3" artifact="$4" digest="$5"
  request -w '%{http_code}' -o "$scratch/response.json" \
    -H "Authorization: Bearer $publisher" -H 'Content-Type: application/java-archive' \
    -H "X-Microi-Request-Id: $request_id" -H "X-Microi-Expected-Generation: $generation" \
    -H "X-Microi-Source-Sha256: $(printf 's%063d' "${version##*.}" | sha256sum | cut -d' ' -f1)" \
    -H "X-Microi-Artifact-Sha256: $digest" --data-binary "@$artifact" "$base/publish/$version"
}

jar_first="$scratch/payload/java-1.0.0.jar"
jar_second="$scratch/payload/java-1.0.1.jar"
digest_first="$(sha256sum "$jar_first" | cut -d' ' -f1)"
digest_second="$(sha256sum "$jar_second" | cut -d' ' -f1)"
request_first="$(cat /proc/sys/kernel/random/uuid)"
request_second="$(cat /proc/sys/kernel/random/uuid)"

printf '%s\n' 'Checking deployment grant and initial version'
test "$(request -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $caller" "$base/status")" = 403
if [[ "$(publish '1.0.0' 0 "$request_first" "$jar_first" "$digest_first")" != 200 ]]; then
  cat "$scratch/response.json" >&2
  exit 1
fi
invoke ping | grep -q '"version":"1.0.0"'
invoke 'sum?a=7&b=5' | grep -q '"sum":12'
invoke 'echo?text=hongdi' | grep -q '"text":"hongdi"'
printf '%s\n' 'Checking replay, generation conflict and artifact mismatch'
test "$(publish '1.0.0' 0 "$request_first" "$jar_first" "$digest_first")" = 200
test "$(publish '1.0.1' 0 "$request_second" "$jar_second" "$digest_second")" = 409
test "$(publish '1.0.1' 1 "$request_second" "$jar_second" "$digest_first")" = 409
(
  while [[ ! -e "$scratch/traffic-done" ]]; do
    invoke ping >>"$scratch/traffic.jsonl" || { touch "$scratch/traffic-failed"; exit 1; }
    printf '\n' >>"$scratch/traffic.jsonl"
    sleep .1
  done
) &
traffic_pid=$!
for attempt in $(seq 1 20); do
  if grep -qs '"version":"1.0.0"' "$scratch/traffic.jsonl"; then break; fi
  sleep .15
done
if [[ "$(publish '1.0.1' 1 "$request_second" "$jar_second" "$digest_second")" != 200 ]]; then
  cat "$scratch/response.json" >&2
  exit 1
fi
for attempt in $(seq 1 20); do
  if grep -qs '"version":"1.0.1"' "$scratch/traffic.jsonl"; then break; fi
  sleep .15
done
touch "$scratch/traffic-done"
wait "$traffic_pid"
traffic_pid=""
test ! -e "$scratch/traffic-failed"
grep -q '"version":"1.0.0"' "$scratch/traffic.jsonl"
grep -q '"version":"1.0.1"' "$scratch/traffic.jsonl"
printf 'Observed %s successful requests across hot cutover\n' "$(wc -l <"$scratch/traffic.jsonl")"
printf '%s\n' 'Checking active version, rollback and restart'
invoke ping | grep -q '"version":"1.0.1"'
read_status | grep -q '"runtimeStatus":"Running"'
request --fail -X POST -H "Authorization: Bearer $publisher" "$base/rollback/2" >/dev/null
invoke ping | grep -q '"version":"1.0.0"'

# 容器短暂退出时 SQLite 活动指针仍可回读，并由原控制器继续路由。
docker restart "$controller_id" >/dev/null
address="$(docker port "$controller_id" 8443/tcp)"
base="https://$address/java-workload/v1/$tenant/$service"
for attempt in $(seq 1 15); do
  if invoke ping 2>/dev/null | grep -q '"version":"1.0.0"'; then
    printf '%s\n' 'JAVA_WORKLOAD_LINUX_E2E_OK'
    exit 0
  fi
  sleep 1
done
printf '%s\n' 'Failed to read the active version after restarting the controller' >&2
exit 1
