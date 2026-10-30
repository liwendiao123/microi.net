#!/bin/sh
# 这是可直接 sh 执行、同时可用标准 ZIP 工具打开的离线包。
set -eu
umask 077
[ "$(uname -m)" = x86_64 ] || { echo 'Microi：此包仅支持 Linux x86_64。' >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo 'Microi：请先 su - 切换 root，再执行 sh /绝对路径/microi-offline-linux-x86_64.zip。' >&2; exit 1; }
archive=$(readlink -f "$0")
scratch=$(mktemp -d /var/tmp/microi-offline.XXXXXXXX)
runtime_stage=''
lock_owned=0
cleanup(){
  status=$?; trap - EXIT HUP INT TERM
  if [ -n "$runtime_stage" ] && [ -d "$runtime_stage" ] && [ ! -L "$runtime_stage" ]; then rm -r -- "$runtime_stage"; fi
  if [ "$lock_owned" = 1 ] && [ "$(cat /run/microi-offline-install.lock/pid)" = "$$" ]; then rm -r -- /run/microi-offline-install.lock; fi
  [ -d "$scratch" ] && [ ! -L "$scratch" ] && rm -r -- "$scratch"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
if ! mkdir /run/microi-offline-install.lock 2>/dev/null; then
  echo 'Microi：已有离线安装锁。请先核对 /run/microi-offline-install.lock/pid 对应进程；不要同时运行两个安装器。' >&2
  exit 1
fi
lock_owned=1
printf '%s\n' "$$" > /run/microi-offline-install.lock/pid
header_size=$((1@HEADER_SIZE@ - 1000000000000))
bb_size=$((1@BB_SIZE@ - 1000000000000))
rt_size=$((1@RT_SIZE@ - 1000000000000))
# head/tail 是干净 Linux 的基础工具；ZIP、Python、Docker 均从包内引导，不需预装 unzip。
tail -c +$((header_size + 1)) "$archive" | head -c "$bb_size" > "$scratch/busybox"
chmod 700 "$scratch/busybox"
bb="$scratch/busybox"
printf '%s  %s\n' '@BB_SHA@' "$bb" | "$bb" sha256sum -c -
tail -c +$((header_size + bb_size + 1)) "$archive" | head -c "$rt_size" > "$scratch/tools.tar.gz"
printf '%s  %s\n' '@RT_SHA@' "$scratch/tools.tar.gz" | "$bb" sha256sum -c -
runtime=/opt/microi-offline/runtime
for p in /opt /opt/microi-offline "$runtime"; do
  [ ! -L "$p" ] || { echo 'Microi：运行时路径不能是软链接。' >&2; exit 1; }
  if [ -e "$p" ]; then
    mode=$(stat -c %a "$p")
    [ "$(stat -c %u "$p")" = 0 ] && [ $((0$mode & 0022)) = 0 ] || { echo 'Microi：运行时目录必须由 root 独占写入。' >&2; exit 1; }
  fi
done
if [ -d "$runtime" ]; then
  [ -f "$runtime/.archive-sha256" ] && [ "$(cat "$runtime/.archive-sha256")" = '@RT_SHA@' ] || { echo 'Microi：已有不同工具运行时，停止覆盖；请保留现有服务并按升级说明处理。' >&2; exit 1; }
else
  available=$("$bb" df -Pk /opt | "$bb" awk 'NR==2 {print $4}')
  [ "$available" -ge 262144 ] || { echo 'Microi：/opt 所在分区需至少 256 MiB 可用空间。' >&2; exit 1; }
  mkdir -p /opt/microi-offline
  runtime_stage=$(mktemp -d /opt/microi-offline/.runtime.XXXXXXXX)
  "$bb" tar -xzf "$scratch/tools.tar.gz" -C "$runtime_stage"
  printf '%s\n' '@RT_SHA@' > "$runtime_stage/.archive-sha256"
  mv -T -- "$runtime_stage" "$runtime"
  runtime_stage=''
fi
export PATH="$runtime/usr/bin:$runtime/bin:$runtime/usr/sbin:$runtime/sbin:$PATH"
# Python 标准库支持 ZIP64；不依赖 BusyBox unzip 对 >4 GiB ZIP 的实现差异。
"$runtime/usr/bin/python3" -I - "$archive" "$scratch/package" <<'MICROI_EXTRACT'
import json,hashlib,os,pathlib,shutil,stat,sys,zipfile
archive,destination=pathlib.Path(sys.argv[1]),pathlib.Path(sys.argv[2])
with zipfile.ZipFile(archive) as z:
    manifest=json.loads(z.read('manifest.json'))
    expected=manifest['files']
    names=z.namelist()
    if len(names)!=len(set(names)) or set(names)!=set(expected)|{'manifest.json'}: raise SystemExit('Microi：ZIP 文件清单不一致')
    required=sum(x.file_size for x in z.infolist())+2*1024**3
    if shutil.disk_usage(destination.parent).free<required: raise SystemExit('Microi：解压盘空间不足')
    destination.mkdir(mode=0o700)
    for info in z.infolist():
        p=pathlib.PurePosixPath(info.filename)
        if p.is_absolute() or '..' in p.parts or '\\' in info.filename or ':' in info.filename or info.is_dir() or stat.S_ISLNK(info.external_attr>>16): raise SystemExit('Microi：ZIP 路径或类型不安全')
        path=destination.joinpath(*p.parts);path.parent.mkdir(parents=True,exist_ok=True)
        h=hashlib.sha256();size=0
        with z.open(info) as source,path.open('xb') as out:
            while block:=source.read(1024*1024):out.write(block);h.update(block);size+=len(block)
        if info.filename!='manifest.json' and (size!=expected[info.filename]['bytes'] or h.hexdigest()!=expected[info.filename]['sha256']):raise SystemExit('Microi：文件摘要不一致 '+info.filename)
MICROI_EXTRACT
bash "$scratch/package/install-microi-offline.sh" "$@"
exit 0
