# 此文件展开到两个在线安装脚本，部署时无需额外下载。
sql_zip() {
  LC_ALL=C UNZIP= UNZIPOPT= ZIPINFO= ZIPINFOOPT= unzip "$@"
}

validate_sql_zip_archive() {
  local archive_path="$1" header listing mode entry_count
  SQL_ARCHIVE_ENTRY=''
  SQL_UNCOMPRESSED_BYTES=''
  if [ ! -f "$archive_path" ] || ! command -v unzip >/dev/null 2>&1; then
    echo 'Microi：错误：数据库 ZIP 不存在，或宿主机缺少 unzip。' >&2
    return 1
  fi

  # 从 ZIP64 中央目录读取 64 位大小，在开始解压前检查成员数量和预算。
  if ! header=$(sql_zip -Z -h "$archive_path") \
    || ! entry_count=$(awk '/number of entries: [0-9]+$/ {print $NF}' <<< "$header"); then
    echo 'Microi：错误：无法读取数据库 ZIP 目录，请核查文件完整性及 unzip 的 ZIP64 支持。' >&2
    return 1
  fi
  if [ "$entry_count" != 1 ]; then
    echo 'Microi：错误：ZIP 内必须且只能有一个 .sql 文件。' >&2
    return 1
  fi
  if ! listing=$(sql_zip -Z -l "$archive_path") \
    || ! read -r mode SQL_UNCOMPRESSED_BYTES < <(awk 'NR == 3 {print $1, $4}' <<< "$listing") \
    || ! SQL_ARCHIVE_ENTRY=$(sql_zip -Z1 "$archive_path"); then
    echo 'Microi：错误：无法读取 ZIP 内的 SQL 文件信息。' >&2
    return 1
  fi
  if ! [[ "$mode" =~ ^[-?][rwxstSTadhl-]{4,10}$ && "$SQL_UNCOMPRESSED_BYTES" =~ ^[1-9][0-9]{0,17}$ ]] \
    || [[ "$SQL_ARCHIVE_ENTRY" == *$'\n'* || "$SQL_ARCHIVE_ENTRY" != *.[sS][qQ][lL] ]]; then
    echo 'Microi：错误：ZIP 内必须是一个非空的普通 .sql 文件。' >&2
    return 1
  fi
  case "/$SQL_ARCHIVE_ENTRY" in
    //*|/[[:alpha:]]:*|*\\*|*/../*|*/./*|*//*)
      echo 'Microi：错误：ZIP 内 SQL 名称包含不安全路径。' >&2
      return 1
      ;;
  esac
}

stage_database_sql() {
  local archive="$1" staged_file="$2" staging_dir="$3" same_disk_as_database="${4:-0}"
  local source_fd archive_path staging_kib copy_count=1
  if ! [ -f "$archive" ] || ! exec {source_fd}< "$archive"; then
    echo "Microi：错误：无法打开数据库 ZIP：$archive" >&2
    return 1
  fi
  archive_path="/proc/self/fd/$source_fd"
  if ! validate_sql_zip_archive "$archive_path"; then
    exec {source_fd}<&-
    return 1
  fi
  case "${DATABASE_TYPE:-}" in SqlServer|SqlServer9) copy_count=2 ;; esac

  staging_kib=$(( (SQL_UNCOMPRESSED_BYTES * copy_count + 1023) / 1024 + 1024 * 1024 ))
  if [ "$same_disk_as_database" = 1 ]; then
    staging_kib=$((staging_kib + (SQL_UNCOMPRESSED_BYTES * (2 + 2 * ${INSTALL_DUAL_ENVIRONMENT:-0}) + 1023) / 1024))
  fi
  if ! microi_check_disk_space "$staging_dir" "$staging_kib"; then
    exec {source_fd}<&-
    return 1
  fi

  # 只解压一次，解包器核验 CRC；固定目标文件名，不用源文件名作 glob 或写入路径。
  echo "Microi：正在校验并解压数据库 SQL（约 $(((SQL_UNCOMPRESSED_BYTES + 1048575) / 1048576)) MiB）..."
  if ! (set -o pipefail; sql_zip -P '' -p "$archive_path" | head -c "$((SQL_UNCOMPRESSED_BYTES + 1))" > "$staged_file") \
    || [ "$(stat -c %s -- "$staged_file")" != "$SQL_UNCOMPRESSED_BYTES" ]; then
    exec {source_fd}<&-
    echo 'Microi：错误：数据库 ZIP 损坏、加密、无法解出声明大小或目标磁盘写入失败。未导入此 SQL。' >&2
    return 1
  fi
  exec {source_fd}<&-
}

detect_sql_database_name_from_file() {
  local sql_file="$1" database_type="$2" candidates status
  local -a patterns
  SQL_DETECTED_DATABASE_NAME=''

  case "$database_type" in
    MySql)
      patterns=(
        -e 's/^[[:space:]]*USE[[:space:]]+([A-Za-z0-9_$-]+)[[:space:]]*;.*$/\1/Ip'
        -e 's/^[[:space:]]*CREATE[[:space:]]+DATABASE([[:space:]]+IF[[:space:]]+NOT[[:space:]]+EXISTS)?[[:space:]]+([A-Za-z0-9_$-]+)([[:space:];].*)?$/\2/Ip'
        -e 's/^[[:space:]]*(--|#|\/\*)?[[:space:]]*Source[[:space:]]+(Database|Schema)[[:space:]]*:[[:space:]]*([A-Za-z0-9_$-]+).*$/\3/Ip'
        -e 's/^[[:space:]]*--.*Database[[:space:]]*:[[:space:]]*([A-Za-z0-9_$-]+).*$/\1/Ip'
        -e 's/^[[:space:]]*--[[:space:]]*Dumping[[:space:]]+database[[:space:]]+structure[[:space:]]+for[[:space:]]+([A-Za-z0-9_$-]+).*$/\1/Ip'
      )
      ;;
    SqlServer|SqlServer9)
      patterns=(
        -e 's/^[[:space:]]*USE[[:space:]]+([A-Za-z0-9_$-]+)[[:space:]]*;?[[:space:]]*$/\1/Ip'
        -e 's/^[[:space:]]*CREATE[[:space:]]+DATABASE[[:space:]]+([A-Za-z0-9_$-]+)([[:space:];].*)?$/\1/Ip'
        -e 's/^[[:space:]]*--.*Database[[:space:]]*:[[:space:]]*([A-Za-z0-9_$-]+).*$/\1/Ip'
      )
      ;;
    PostgreSql)
      patterns=(
        -e 's/^[[:space:]]*\\(connect|c)[[:space:]]+(-reuse-previous=on[[:space:]]+)?([A-Za-z0-9_$-]+).*$/\3/Ip'
        -e 's/^[[:space:]]*CREATE[[:space:]]+DATABASE[[:space:]]+([A-Za-z0-9_$-]+)([[:space:];].*)?$/\1/Ip'
        -e 's/^[[:space:]]*--.*Database[[:space:]]*:[[:space:]]*([A-Za-z0-9_$-]+).*$/\1/Ip'
      )
      ;;
    *) return 0 ;;
  esac

  # 大包可能包含数百万条 INSERT，只送相关行进入库名匹配。保留前两个不同候选即可判断冲突。
  if ! candidates=$(
    set -o pipefail
    {
      status=0
      LC_ALL=C grep -aiE '^[[:space:]]*(USE[[:space:]]|CREATE[[:space:]]+DATABASE[[:space:]]|--|#|/\*|Source[[:space:]]|\\(connect|c)[[:space:]])' -- "$sql_file" || status=$?
      [ "$status" -le 1 ]
    } | LC_ALL=C tr -d '\r`"[]' | LC_ALL=C sed -nE "${patterns[@]}" | LC_ALL=C awk -v database_type="$database_type" '
      {
        name=$0
        key=tolower(name)
        if (database_type=="MySql" && key ~ /^(mysql|information_schema|performance_schema|sys)$/) next
        if (database_type ~ /^SqlServer/ && key ~ /^(master|tempdb|model|msdb)$/) next
        if (database_type=="PostgreSql" && key ~ /^(postgres|template0|template1)$/) next
        if (count<2 && (!count || key!=first)) { if (!count) first=key; print name; count++ }
      }'
  ); then
    echo 'Microi：错误：读取 SQL 以识别数据库名失败。' >&2
    return 1
  fi
  if [[ "$candidates" == *$'\n'* ]]; then
    printf 'Microi：错误：SQL 中有多个不同的业务数据库名，无法安全确定唯一还原目标：\n%s\n' "$candidates" >&2
    return 1
  fi
  if [ -n "$candidates" ] && ! microi_database_name_is_safe "$candidates"; then
    echo 'Microi：错误：SQL 中识别到不安全的数据库名，无法自动还原。' >&2
    return 1
  fi
  SQL_DETECTED_DATABASE_NAME="$candidates"
}

verify_mysql_restore_target_empty() {
  local summary
  if ! summary=$(run_mysql_client 0 --batch --skip-column-names -e "
SELECT (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='${DATABASE_NAME}'),
       (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='${DATABASE_NAME}')
     + (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='${DATABASE_NAME}')
     + (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA='${DATABASE_NAME}');"); then
    echo 'Microi：错误：无法检查 MySQL 目标数据库，尚未开始恢复。' >&2
    return 1
  fi
  summary=${summary//$'\r'/}
  case "$summary" in
    $'0\t0'|$'1\t0') MYSQL_TARGET_DATABASE_EXISTS="${summary:0:1}" ;;
    *)
      echo "Microi：错误：MySQL 目标数据库 ${DATABASE_NAME} 含已有对象或无法验证为空，已停止恢复。" >&2
      return 1
      ;;
  esac
}

emit_mysql_import_preamble() {
  # SQL 兼容和传输等待仅作用于恢复会话；托管库可省掉大批恢复产生的 binlog。
  printf "SET SESSION innodb_strict_mode=OFF; SET SESSION sql_mode='NO_ENGINE_SUBSTITUTION';\n"
  if [ "$DATABASE_SERVICE_MODE" = managed ]; then
    printf 'SET SESSION sql_log_bin=0;\n'
  fi
  printf 'SET SESSION net_read_timeout=600; SET SESSION net_write_timeout=600; SET autocommit=0;\n'
}

restore_mysql_dump() (
  set -o pipefail
  local sql_file="$1" view_marker view_offset='' grep_status=0
  local -a mysql_options=(--binary-mode=1 --quick --max-allowed-packet=512M)
  view_marker=$(LC_ALL=C grep -a -b -m 1 '^-- View structure' -- "$sql_file") || grep_status=$?
  if [ "$grep_status" -gt 1 ]; then
    echo 'Microi：错误：无法读取待导入的 SQL 文件。' >&2
    return 1
  fi
  if [ "$grep_status" = 0 ]; then view_offset=${view_marker%%:*}; fi

  # 源文件读取失败时不发送 COMMIT。Navicat 视图依赖仍先播种、再严格复验。
  if ! {
    emit_mysql_import_preamble &&
      { if [ -n "$view_offset" ]; then head -c "$view_offset" -- "$sql_file"; else cat -- "$sql_file"; fi; } \
        | LC_ALL=C sed '/^[[:space:]]*SET[[:space:]]\+AUTOCOMMIT[[:space:]]*=/Id' &&
      printf '\nCOMMIT;\n'
  } | run_mysql_client 1 "${mysql_options[@]}"; then
    echo 'Microi：错误：MySQL 表或数据导入失败，已停止后续安装。' >&2
    return 1
  fi
  if [ -z "$view_offset" ]; then return 0; fi

  local -a view_options=("${mysql_options[@]}" --force)
  if ! {
    emit_mysql_import_preamble && tail -c "+$((view_offset + 1))" -- "$sql_file" && printf '\nCOMMIT;\n'
  } | run_mysql_client 1 "${view_options[@]}" > "$SQL_TMP_DIR/view-seed.log" 2>&1 \
    || ! {
      emit_mysql_import_preamble && tail -c "+$((view_offset + 1))" -- "$sql_file" && printf '\nCOMMIT;\n'
    } | run_mysql_client 1 "${mysql_options[@]}"; then
    echo 'Microi：错误：MySQL 视图导入或严格复验失败，已停止后续安装。' >&2
    if [ -s "$SQL_TMP_DIR/view-seed.log" ]; then tail -n 30 "$SQL_TMP_DIR/view-seed.log" >&2; fi
    return 1
  fi
)

copy_mysql_development_data() (
  set -o pipefail
  local source="$1"
  local -a options=(--single-transaction --quick --no-tablespaces --hex-blob --set-gtid-purged=OFF
    --routines --triggers --events --skip-add-drop-table --skip-add-locks --default-character-set=utf8mb4 --max-allowed-packet=512M)
  local -a dump
  if [ "$DATABASE_SERVICE_MODE" = external ]; then
    dump=(docker run --rm -i --network "${2:-microi}" --user 0:0)
    if [ "${MYSQL_EXTERNAL_USE_HOST_GATEWAY:-0}" = 1 ]; then dump+=(--add-host host.docker.internal:host-gateway); fi
    dump+=(-v "$MYSQL_CLIENT_CONFIG_FILE:/tmp/source.cnf:ro,Z" --entrypoint /bin/sh "$MYSQL_CLIENT_IMAGE" -c '
      set -e
      config=$(mktemp)
      chmod 600 "$config"
      cat /tmp/source.cnf > "$config"
      if mysqldump --help | grep -q column-statistics; then set -- --column-statistics=0 "$@"; fi
      exec mysqldump --defaults-extra-file="$config" "$@"
    ' source-dump)
  else
    dump=(docker exec -i "$DATABASE_CONTAINER_NAME" /bin/sh -c '
      set -e
      [ -n "${MYSQL_ROOT_PASSWORD:-}" ] || exit 1
      export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
      exec mysqldump --protocol=TCP --host=127.0.0.1 "$@"
    ' source-dump --port="$DATABASE_INTERNAL_PORT" --user="$DATABASE_USER")
  fi
  {
    emit_mysql_import_preamble &&
      "${dump[@]}" "${options[@]}" "$source" &&
      printf '\nCOMMIT;\n'
  } | run_mysql_client 1 --binary-mode=1 --quick --max-allowed-packet=512M || return 1
  local counts
  counts=$(run_mysql_client 0 -N -B -e "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$source'),(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DATABASE_NAME');") || return 1
  local original copied
  read -r original copied <<< "${counts//$'\r'/}"
  [[ "$original" =~ ^[1-9][0-9]*$ && "$original" = "$copied" ]] || return 1
)

copy_sqlserver_development_data() (
  local source="$1" folder file
  folder=$(docker exec "$DATABASE_CONTAINER_NAME" mktemp -d /var/opt/mssql/data/dev-copy.XXXXXXXX) || return 1
  [[ "$folder" =~ ^/var/opt/mssql/data/dev-copy\.[A-Za-z0-9]{8}$ ]] || return 1
  file="$folder/source.bak"
  trap 'docker exec "$DATABASE_CONTAINER_NAME" rm -f -- "$file" >/dev/null; docker exec "$DATABASE_CONTAINER_NAME" rmdir -- "$folder" >/dev/null' EXIT
  DATABASE_NAME=master database_exec_sql_stdin <<SQL
SET NOCOUNT ON;
IF DB_ID(N'$DEV_DATABASE_NAME') IS NOT NULL THROW 50001, 'Development database already exists', 1;
BACKUP DATABASE [$source] TO DISK=N'$file' WITH COPY_ONLY, CHECKSUM;
DECLARE @move nvarchar(max) = N'';
SELECT @move += N', MOVE ' + QUOTENAME(name, '''') + N' TO ' +
  QUOTENAME(N'/var/opt/mssql/data/$DEV_DATABASE_NAME' + N'_' + CONVERT(nvarchar(10),file_id)
    + CASE WHEN type=1 THEN N'.ldf' ELSE N'.mdf' END, '''')
FROM sys.master_files WHERE database_id=DB_ID(N'$source');
DECLARE @restore nvarchar(max) = N'RESTORE DATABASE [$DEV_DATABASE_NAME] FROM DISK=N''$file'' WITH CHECKSUM, RECOVERY' + @move;
EXEC sys.sp_executesql @restore;
SQL
)

bind_development_tenant() {
  local source="$1" name='sys_osclients' client='OsClient' title='ClientName' secret='AuthSecret'
  local kind='OsClientType' network='OsClientNetwork' enabled='IsEnable' deleted='IsDeleted'
  local check
  if [ "$DATABASE_CHOICE" = 6 ]; then
    client='"OsClient"'; title='"ClientName"'; secret='"AuthSecret"'
    kind='"OsClientType"'; network='"OsClientNetwork"'; enabled='"IsEnable"'; deleted='"IsDeleted"'
  elif [ "$DATABASE_CHOICE" = 3 ]; then
    name='dbo.sys_osclients'
  fi
  local scope="$kind='$RUNTIME_OS_CLIENT_TYPE' AND $network='$RUNTIME_OS_CLIENT_NETWORK' AND COALESCE($deleted,0)=0"
  check=$(database_exec_sql "SELECT 'MICROI_COPY_TENANT_OK' AS Marker WHERE (SELECT COUNT(*) FROM $name WHERE $scope AND $client='$source' AND $enabled=1)=1 AND NOT EXISTS(SELECT 1 FROM $name WHERE $scope AND $client='$OS_CLIENT');") || return 1
  printf '%s\n' "$check" | grep -Eq '^[[:space:]]*MICROI_COPY_TENANT_OK[[:space:]]*$' || {
    echo 'Microi：开发副本中存在同名租户或未找到唯一正式主租户，已停止以避免串库。' >&2
    return 1
  }
  printf '%s\n' "UPDATE $name SET $client='$OS_CLIENT', $title='$OS_CLIENT', $secret='$AUTH_SECRET' WHERE $scope AND $client='$source' AND $enabled=1;" | database_exec_sql_stdin || return 1
  check=$(database_exec_sql "SELECT 'MICROI_COPY_TENANT_BOUND' AS Marker FROM $name WHERE $scope AND $enabled=1 AND $client='$OS_CLIENT' AND NOT EXISTS(SELECT 1 FROM $name WHERE $scope AND $enabled=1 AND $client='$source');") || return 1
  printf '%s\n' "$check" | grep -Eq '^[[:space:]]*MICROI_COPY_TENANT_BOUND[[:space:]]*$'
}

clone_custom_database() {
  local source="$1" source_client="$2"
  microi_database_name_is_safe "$source" && microi_database_name_is_safe "$DATABASE_NAME" &&
    [ "$DATABASE_NAME" = "${source}_dev" ] && [ "$OS_CLIENT" = "${source_client}_dev" ] || return 1
  case "$DATABASE_CHOICE" in
    1|2)
      run_mysql_client 0 -e "CREATE DATABASE \`$DATABASE_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" || return 1
      copy_mysql_development_data "$source" "${3:-microi}" || return 1
      ;;
    3) copy_sqlserver_development_data "$source" || return 1 ;;
    6)
      docker exec -e PGPASSWORD="$DATABASE_PASSWORD" -i "$DATABASE_CONTAINER_NAME" psql -X -v ON_ERROR_STOP=1 -U "$DATABASE_USER" -d postgres \
        -c "CREATE DATABASE \"$DATABASE_NAME\" WITH TEMPLATE \"$source\";" || return 1
      ;;
    *) return 1 ;;
  esac
  bind_development_tenant "$source_client"
}
