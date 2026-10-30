#!/bin/bash
set -euo pipefail
SOURCE=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)/install-microi.sh
TEST_DIR=$(mktemp -d /tmp/microi-mysql-ready.XXXXXXXX)
trap 'status=$?; [ -d "$TEST_DIR" ] && [ ! -L "$TEST_DIR" ] && rm -r -- "$TEST_DIR"; exit "$status"' EXIT
body=$(awk '$0=="run_mysql_client() {"{copy=1} copy{print} copy&&/^}$/{exit}' "$SOURCE")
[ -n "$body" ]; eval "$body"
mkdir "$TEST_DIR/bin"
cat > "$TEST_DIR/bin/mysql" <<'SH'
#!/bin/sh
set -eu
protocol=socket
for argument in "$@"; do [ "$argument" != --protocol=TCP ] || protocol=tcp; done
# 临时初始化服务只接受 socket；正式服务接受 TCP。以实际返回码验证就绪语义。
if [ "$SERVER_PHASE" = init ] && [ "$protocol" = tcp ]; then exit 1; fi
printf '%s\n' "$@" > "$TEST_DIR/arguments"
[ "$MYSQL_PWD" = "$MYSQL_ROOT_PASSWORD" ]
SH
chmod 755 "$TEST_DIR/bin/mysql"
export TEST_DIR PATH="$TEST_DIR/bin:$PATH" MYSQL_ROOT_PASSWORD=fixture-only-not-a-real-password
DATABASE_SERVICE_MODE=docker DATABASE_CONTAINER_NAME=fixture DATABASE_USER=root DATABASE_NAME=fixture_db DATABASE_INTERNAL_PORT=3306
docker(){ [ "$1" = exec ] && [ "$2" = -i ] && [ "$3" = fixture ] || return 9; shift 3; "$@"; }
export SERVER_PHASE=init
if run_mysql_client 0 -e 'SELECT 1'; then echo 'FAIL temporary socket was accepted'; exit 1; fi
export SERVER_PHASE=ready
run_mysql_client 1 -e 'SELECT 1'
grep -qx -- '--protocol=TCP' "$TEST_DIR/arguments"
grep -qx fixture_db "$TEST_DIR/arguments"
if grep -qF "$MYSQL_ROOT_PASSWORD" "$TEST_DIR/arguments"; then echo 'FAIL secret leaked into argv'; exit 1; fi
echo 'PASS temporary socket rejected; final TCP accepted; database/SQL forwarded; secret stays in container environment'
