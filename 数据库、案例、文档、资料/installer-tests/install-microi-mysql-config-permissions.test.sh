#!/usr/bin/env bash
# 非 root 容器用户需要读取非敏感服务配置；严格 umask 不能悄悄改变 MySQL 大小写行为。
set -euo pipefail
SOURCE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)/install-microi.sh
TEST_DIR=$(mktemp -d /tmp/microi-mysql-config-mode.XXXXXXXX)
trap 'status=$?; [ -d "$TEST_DIR" ] && [ ! -L "$TEST_DIR" ] && rm -r -- "$TEST_DIR"; exit "$status"' EXIT
body=$(awk '$0=="write_mysql_server_config() {"{copy=1} copy{print} copy&&/^}$/{exit}' "$SOURCE")
[ -n "$body" ] || { echo 'Missing write_mysql_server_config'; exit 1; }
eval "$body"
generate_mysql_config(){ printf '[mysqld]\nlower_case_table_names = 1\n'; }
umask 077
write_mysql_server_config "$TEST_DIR/my.cnf"
[ "$(stat -c %a "$TEST_DIR/my.cnf")" = 644 ]
grep -qx 'lower_case_table_names = 1' "$TEST_DIR/my.cnf"
generate_mysql_config(){ return 23; }
if write_mysql_server_config "$TEST_DIR/generator-failed.cnf"; then echo 'Generator failure was swallowed'; exit 1; fi
generate_mysql_config(){ printf '[mysqld]\n'; }
chmod(){ return 29; }
if write_mysql_server_config "$TEST_DIR/permission-failed.cnf"; then echo 'Permission failure was swallowed'; exit 1; fi
echo 'PASS MySQL config readable under umask 077; generator/chmod failures preserved'
