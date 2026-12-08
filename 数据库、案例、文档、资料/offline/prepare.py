#!/usr/bin/env python3
"""联网制包；只写显式输出目录，不在制包主机安装 Docker 或修改已有服务。"""
import argparse
import base64
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent
RUNTIME = '/opt/microi-offline/runtime'
DOCKER_VERSION = '29.8.1'
COMPOSE_VERSION = '2.39.4'
ALPINE = 'https://dl-cdn.alpinelinux.org/alpine/v3.21/main/x86_64'


def sha(path):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def disk_guard_release(installer):
    entry = re.search(r"^\s+linux-x64\) expected='([a-f0-9]{64})'; url='(https://file\.microi\.net/[a-zA-Z0-9/_.%-]+)' ;;$", installer, re.M)
    if not entry:
        raise ValueError('冻结的安装器没有可验证的 Linux x64 宿主磁盘维护制品')
    return entry.group(1), entry.group(2)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def fetch(url, target, expected=None, headers=None):
    # 只复用有独立回执且字节仍一致的缓存；中断文件绝不当成功下载。
    receipt = target.with_name(target.name + '.download.json')
    if target.is_file() and receipt.is_file():
        saved = json.loads(receipt.read_text(encoding='utf-8'))
        if saved['url'] == url and sha(target) == saved['sha256'] and (not expected or saved['sha256'] == expected):
            return target
    partial = target.with_name(target.name + '.partial')
    partial_receipt = target.with_name(target.name + '.partial.json')
    target.parent.mkdir(parents=True, exist_ok=True)
    print('下载:', target.name, flush=True)
    for attempt in range(3):
        try:
            saved_partial = json.loads(partial_receipt.read_text()) if partial_receipt.exists() else {}
            offset = partial.stat().st_size if partial.exists() and (expected or saved_partial.get('url') == url) else 0
            request_headers = dict(headers or {})
            if offset:
                request_headers['Range'] = f'bytes={offset}-'
                if saved_partial.get('etag'):
                    request_headers['If-Range'] = saved_partial['etag']
            with urllib.request.urlopen(urllib.request.Request(url, headers=request_headers), timeout=90) as response:
                status = getattr(response, 'status', 200)
                if status == 206:
                    content_range = re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)', response.headers.get('Content-Range', ''))
                    if not content_range or int(content_range[1]) != offset:
                        raise ValueError('下载续传范围不一致')
                    total = int(content_range[3])
                else:
                    # 不支持 Range 或源已变化时必须重写，不能把完整文件接到旧片段后。
                    offset = 0
                    total = int(response.headers['Content-Length']) if response.headers.get('Content-Length') else None
                write_json(partial_receipt, {'url': url, 'etag': response.headers.get('ETag'), 'total': total})
                with partial.open('ab' if offset else 'wb') as output:
                    shutil.copyfileobj(response, output, 1024 * 1024)
            if total is not None and partial.stat().st_size != total:
                raise OSError('下载中断，保留已确认前缀续传: ' + target.name)
            actual = sha(partial)
            if expected and actual != expected:
                partial.unlink(missing_ok=True)
                partial_receipt.unlink(missing_ok=True)
                raise ValueError('下载摘要不一致: ' + target.name)
            partial.replace(target)
            write_json(receipt, {'url': url, 'sha256': actual, 'bytes': target.stat().st_size})
            partial_receipt.unlink(missing_ok=True)
            return target
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2)


class Registry:
    def __init__(self, image):
        self.host, path = image.split('/', 1)
        self.repository, self.tag = path.rsplit(':', 1)
        self.token = None

    def request(self, kind, name):
        url = f'https://{self.host}/v2/{self.repository}/{kind}/{name}'
        headers = {'Accept': ', '.join(['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json', 'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'])}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=90)
        except urllib.error.HTTPError as error:
            if error.code != 401 or self.token:
                raise
            challenge = error.headers['WWW-Authenticate']
            fields = dict(re.findall(r'(\w+)="([^"]+)"', challenge))
            token_url = fields.pop('realm') + '?' + urllib.parse.urlencode(fields)
            with urllib.request.urlopen(token_url, timeout=30) as response:
                self.token = json.load(response)['token']
            return self.request(kind, name)

    def manifest(self, reference):
        with self.request('manifests', reference) as response:
            raw = response.read()
        digest = 'sha256:' + hashlib.sha256(raw).hexdigest()
        if reference.startswith('sha256:') and reference != digest:
            raise ValueError('镜像清单摘要不一致')
        value = json.loads(raw)
        if 'manifests' in value:
            candidates = [row for row in value['manifests'] if row.get('platform', {}).get('os') == 'linux' and row['platform'].get('architecture') == 'amd64']
            if len(candidates) != 1:
                raise ValueError('镜像缺少唯一 linux/amd64 清单')
            return self.manifest(candidates[0]['digest'])
        return digest, value

    def blob(self, digest, cache):
        target = cache / digest.replace(':', '-')
        if target.is_file() and sha(target) == digest.split(':')[1]:
            return target
        partial = target.with_suffix('.partial')
        with self.request('blobs', digest) as response, partial.open('wb') as output:
            shutil.copyfileobj(response, output, 1024 * 1024)
        if sha(partial) != digest.split(':')[1]:
            raise ValueError('镜像层摘要不一致')
        partial.replace(target)
        return target


def discover_images(text=None):
    if text is None:
        text = (SOURCE / 'install-microi.sh').read_text(encoding='utf-8-sig')
    patterns = [r'microios/mysql:5\.7', r'microios/mysql:8\.0', r'microios/redis:[\w.-]+', r'microios/mongo:latest', r'microios/minio:latest', r'microios/minio-mc:[\w.:-]+', r'microios/microi-api:latest', r'microios/microi-client-dev:latest', r'microios/microi-panel:[\w.-]+']
    result = []
    for pattern in patterns:
        matches = sorted(set(re.findall('registry.cn-hangzhou.aliyuncs.com/' + pattern, text)))
        if len(matches) != 1:
            raise ValueError('在线安装器镜像定义缺失或有歧义: ' + pattern)
        result.append(matches[0])
    return result


def save_image(image, output, cache, pinned_digest=None):
    registry = Registry(image)
    digest, manifest = registry.manifest(pinned_digest or registry.tag)
    config = registry.blob(manifest['config']['digest'], cache)
    settings = json.loads(config.read_text())
    if settings.get('os') != 'linux' or settings.get('architecture') != 'amd64':
        raise ValueError('镜像架构不符: ' + image)
    receipt = output.with_suffix('.json')
    if output.is_file() and receipt.is_file():
        old = json.loads(receipt.read_text())
        if old['digest'] == digest and sha(output) == old['sha256']:
            return old
    print('导出镜像:', image, digest, flush=True)
    # OCI 压缩层逐层验签、解压成 Docker save 格式；无需把镜像拉到主机 Docker/VHD。
    partial = output.with_suffix('.partial')
    total = 0
    with tarfile.open(partial, 'w:gz', compresslevel=1) as archive:
        config_name = manifest['config']['digest'].split(':')[1] + '.json'
        archive.add(config, config_name)
        layers = []
        for index, layer in enumerate(manifest['layers']):
            blob = registry.blob(layer['digest'], cache)
            temporary = cache / 'expanded-layer.tar'
            try:
                with blob.open('rb') as test:
                    compressed = test.read(2) == b'\x1f\x8b'
                with (gzip.open(blob, 'rb') if compressed else blob.open('rb')) as source, temporary.open('wb') as dest:
                    shutil.copyfileobj(source, dest, 1024 * 1024)
                if 'sha256:' + sha(temporary) != settings['rootfs']['diff_ids'][index]:
                    raise ValueError('镜像解压层摘要不一致')
                name = f'{index:03d}/layer.tar'
                layers.append(name)
                archive.add(temporary, name)
                total += temporary.stat().st_size
            finally:
                temporary.unlink(missing_ok=True)
        raw = json.dumps([{'Config': config_name, 'RepoTags': [image], 'Layers': layers}]).encode()
        info = tarfile.TarInfo('manifest.json'); info.size = len(raw)
        archive.addfile(info, io.BytesIO(raw))
    partial.replace(output)
    result = {'image': image, 'digest': digest, 'imageId': manifest['config']['digest'], 'archive': 'images/' + output.name, 'bytes': output.stat().st_size, 'unpackedBytes': total, 'sha256': sha(output)}
    write_json(receipt, result)
    return result


def relocate_elf(data):
    # 把新的解释器字符串放进独立只读 LOAD 段，内核与 musl 均可读取。
    # musl 会从内存中的 PT_INTERP 而非仅文件偏移推导前缀；只改 offset 会丢失工具库路径。
    if data[:6] != b'\x7fELF\x02\x01':
        return data
    value = bytearray(data)
    offset = struct.unpack_from('<Q', value, 32)[0]
    size, count = struct.unpack_from('<HH', value, 54)
    headers = [offset + size * index for index in range(count)]
    notes = [p for p in headers if struct.unpack_from('<I', value, p)[0] == 4]
    top = max(struct.unpack_from('<Q', value, p + 16)[0] + struct.unpack_from('<Q', value, p + 40)[0] for p in headers if struct.unpack_from('<I', value, p)[0] == 1)
    for index in range(count):
        location = offset + size * index
        if struct.unpack_from('<I', value, location)[0] == 3:
            interpreter = (RUNTIME + '/lib/ld-musl-x86_64.so.1\0').encode()
            old_offset = struct.unpack_from('<Q', value, location + 8)[0]
            old_size = struct.unpack_from('<Q', value, location + 32)[0]
            if b'musl' not in value[old_offset:old_offset + old_size]:
                raise ValueError('工具运行时出现非 musl ELF')
            if not notes:
                raise ValueError('工具 ELF 缺少可安全重定位的 NOTE 段')
            # NOTE 只含构建标识，不是程序运行依赖；不更改已有可执行/数据 LOAD 的任何地址。
            position = (len(value) + 4095) // 4096 * 4096
            address = (top + 4095) // 4096 * 4096
            value.extend(b'\0' * (position - len(value)))
            struct.pack_into('<IIQQQQQQ', value, notes[0], 1, 4, position, address, address, len(interpreter), len(interpreter), 4096)
            struct.pack_into('<QQQ', value, location + 8, position, address, address)
            struct.pack_into('<QQ', value, location + 32, len(interpreter), len(interpreter))
            value.extend(interpreter)
    return bytes(value)


def build_tools(cache, output):
    index = fetch(ALPINE + '/APKINDEX.tar.gz', cache / 'APKINDEX.tar.gz')
    with tarfile.open(index) as archive:
        text = archive.extractfile('APKINDEX').read().decode()
    packages, providers = {}, {}
    for block in text.split('\n\n'):
        row = dict(line.split(':', 1) for line in block.splitlines() if ':' in line)
        if 'P' not in row:
            continue
        packages[row['P']] = row
        for provided in row.get('p', '').split():
            providers.setdefault(re.split('[<>=~]', provided)[0], row['P'])
    selected = {}
    def include(name):
        if name.startswith('!'):
            return
        name = re.split('[<>=~]', name)[0]
        name = name if name in packages else providers.get(name, name)
        if name in selected:
            return
        if name not in packages:
            raise ValueError('工具依赖未解析: ' + name)
        row = packages[name]; selected[name] = row
        for dependency in row.get('D', '').split():
            include(dependency)
    for name in ['busybox-static', 'bash', 'curl', 'openssl', 'unzip', 'python3', 'iptables', 'iproute2', 'xz', 'procps-ng', 'coreutils', 'util-linux', 'ca-certificates-bundle']:
        include(name)
    files = {}
    provenance = []
    for name, row in sorted(selected.items()):
        url = ALPINE + '/' + name + '-' + row['V'] + '.apk'
        path = fetch(url, cache / (name + '-' + row['V'] + '.apk'))
        provenance.append({'package': name, 'version': row['V'], 'license': row.get('L'), 'url': url, 'sha256': sha(path)})
        # APK 的签名/控制成员不进入运行时；保留包内许可和依赖链接，不执行维护脚本。
        with tarfile.open(path, 'r:gz', ignore_zeros=True) as archive:
            for member in archive:
                key = member.name.lstrip('./')
                if not key or member.name.startswith('.') or member.isdir():
                    continue
                parts = PurePosixPath(key).parts
                if '..' in parts or member.name.startswith('/'):
                    raise ValueError('APK 路径越界')
                if member.isfile():
                    files[key] = (member, relocate_elf(archive.extractfile(member).read()))
                elif member.issym() or member.islnk():
                    files[key] = (member, None)
    path_text = (RUNTIME + '/lib:' + RUNTIME + '/usr/lib\n').encode()
    info = tarfile.TarInfo('etc/ld-musl-x86_64.path'); info.mode = 0o644; info.size = len(path_text)
    files[info.name] = (info, path_text)
    raw = json.dumps(provenance, ensure_ascii=False, indent=2).encode()
    info = tarfile.TarInfo('PROVENANCE.json'); info.mode = 0o644; info.size = len(raw)
    files[info.name] = (info, raw)
    # 工具内容相同时生成相同归档，重制业务 ZIP 不应被误判为需要替换运行中 Python。
    with output.open('wb') as sink, gzip.GzipFile(fileobj=sink, mode='wb', filename='', mtime=0, compresslevel=6) as compressed, tarfile.open(fileobj=compressed, mode='w') as archive:
        for name, (member, data) in sorted(files.items()):
            member.name = name; member.uid = member.gid = 0; member.uname = member.gname = 'root'; member.mtime = 0
            if data is not None:
                member.size = len(data)
            archive.addfile(member, io.BytesIO(data) if data is not None else None)
    busy = next(data for name, (_, data) in files.items() if name.endswith('/busybox.static'))
    return busy, provenance


def add_sfx(output, runtime_archive, busybox):
    header = (HERE / 'self-extract.sh').read_text(encoding='utf-8').replace('\r\n', '\n')
    # 固定宽度占位，前导 shell、静态解压器和运行时的偏移不受数字位数影响。
    for marker, value in [('BB_SIZE', len(busybox)), ('RT_SIZE', runtime_archive.stat().st_size)]:
        header = header.replace('@' + marker + '@', str(value).zfill(12))
    header = header.replace('@BB_SHA@', hashlib.sha256(busybox).hexdigest()).replace('@RT_SHA@', sha(runtime_archive))
    header = header.replace('@HEADER_SIZE@', '0' * 12)
    header = header.replace('0' * 12, str(len(header.encode())).zfill(12), 1)
    with output.open('wb') as stream:
        stream.write(header.encode()); stream.write(busybox)
        with runtime_archive.open('rb') as source:
            shutil.copyfileobj(source, stream)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, required=True)
    parser.add_argument('--tools-only', action='store_true')
    parser.add_argument('--refresh-inputs', action='store_true', help='显式冻结新的安装脚本候选；默认续做同一输入快照')
    parser.add_argument('--refresh-images', action='store_true', help='显式重新解析浮动镜像标签；默认复用同一镜像摘要锁')
    args = parser.parse_args()
    root = args.output_dir.resolve(); root.mkdir(parents=True, exist_ok=True)
    cache = root / 'cache'; cache.mkdir(exist_ok=True)
    inputs = root / 'inputs'; inputs.mkdir(exist_ok=True)
    script_names = ['install-microi.sh', 'install-microi-offline.sh', 'install-microi-panel.sh']
    library_names = ['verify.py', 'extract.py', 'offline-functions.sh', 'install-runtime.sh', 'README.md']
    # 下载可能持续数分钟；整轮固定脚本和镜像选择，避免并发面板发布造成包内版本混搭。
    for name in script_names:
        target = inputs / name
        if args.refresh_inputs or not target.exists():
            target.write_text((SOURCE / name).read_text(encoding='utf-8-sig').replace('\r\n', '\n'), encoding='utf-8', newline='\n')
    scripts = {name: (inputs / name).read_text(encoding='utf-8') for name in script_names}
    (inputs / 'offline').mkdir(exist_ok=True)
    for name in library_names:
        target = inputs / 'offline' / name
        if args.refresh_inputs or not target.exists():
            shutil.copyfile(HERE / name, target)
    if shutil.disk_usage(root).free < 25 * 1024 ** 3:
        raise SystemExit('制包目录需至少 25 GiB 可用空间（镜像层、压缩包与 ZIP 峰值）。')
    runtime = root / 'tools.tar.gz'
    busybox, provenance = build_tools(cache, runtime)
    (root / 'busybox.static').write_bytes(busybox)
    if args.tools_only:
        return
    package = root / 'package'; package.mkdir(exist_ok=True)
    (package / 'images').mkdir(exist_ok=True); (package / 'sql').mkdir(exist_ok=True); (package / 'runtime').mkdir(exist_ok=True)
    guard_hash, guard_url = disk_guard_release(scripts['install-microi.sh'])
    if 'microi-disk-guard-$platform' not in scripts['install-microi-panel.sh'] or disk_guard_release(scripts['install-microi-panel.sh']) != (guard_hash, guard_url):
        raise ValueError('平台和面板安装器必须使用同一份宿主磁盘维护制品')
    guard = fetch(guard_url, cache / ('microi-disk-guard-' + guard_hash), guard_hash)
    if not 0 < guard.stat().st_size <= 32 * 1024 * 1024:
        raise ValueError('宿主磁盘维护制品超出大小预算')
    shutil.copyfile(guard, package / 'runtime/microi-disk-guard-linux-x64')
    images = []
    lock_path = root / 'image-lock.json'
    image_lock = {} if args.refresh_images or not lock_path.exists() else json.loads(lock_path.read_text(encoding='utf-8'))
    for image in discover_images(scripts['install-microi.sh']):
        name = image.rsplit('/', 1)[1].replace(':', '-') + '.tar.gz'
        pinned = image_lock.get(image)
        if pinned is not None and not re.fullmatch(r'sha256:[0-9a-f]{64}', pinned):
            raise ValueError('镜像摘要锁无效: ' + image)
        row = save_image(image, package / 'images' / name, cache, pinned)
        images.append(row)
        image_lock[image] = row['digest']
        write_json(lock_path, image_lock)
    docker = fetch(f'https://download.docker.com/linux/static/stable/x86_64/docker-{DOCKER_VERSION}.tgz', cache / 'docker.tgz')
    compose = fetch(f'https://github.com/docker/compose/releases/download/v{COMPOSE_VERSION}/docker-compose-linux-x86_64', cache / 'docker-compose')
    sums = fetch(f'https://github.com/docker/compose/releases/download/v{COMPOSE_VERSION}/checksums.txt', cache / 'compose-checksums.txt')
    if not re.search(r'^' + sha(compose) + r'\s+\*?docker-compose-linux-x86_64$', sums.read_text(), re.M):
        raise ValueError('Docker Compose 官方摘要不匹配')
    shutil.copyfile(docker, package / 'runtime/docker.tgz'); shutil.copyfile(compose, package / 'runtime/docker-compose'); shutil.copyfile(runtime, package / 'runtime/tools.tar.gz')
    sql = fetch('https://file.microi.net/install/microi_empty_mysql57.sql.zip', cache / 'microi_empty_mysql57.sql.zip')
    with zipfile.ZipFile(sql) as archive:
        if len(archive.infolist()) != 1 or archive.testzip() is not None or not archive.namelist()[0].lower().endswith('.sql'):
            raise ValueError('官方数据库 ZIP 无效')
    shutil.copyfile(sql, package / 'sql/microi_empty_mysql57.sql.zip')
    for name in script_names:
        (package / name).write_text(scripts[name], encoding='utf-8', newline='\n')
    (package / 'offline').mkdir(exist_ok=True)
    for name in library_names:
        shutil.copyfile(inputs / 'offline' / name, package / 'offline' / name)
    image_paths = {row['archive'] for row in images}
    files = {p.relative_to(package).as_posix(): {'bytes': p.stat().st_size, 'sha256': sha(p)} for p in sorted(package.rglob('*')) if p.is_file() and p.name != 'manifest.json' and (p.relative_to(package).parts[0] != 'images' or p.relative_to(package).as_posix() in image_paths)}
    manifest = {'schema': 1, 'architecture': 'x86_64', 'createdAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'profile': 'core-mysql57', 'dockerVersion': DOCKER_VERSION, 'composeVersion': COMPOSE_VERSION, 'images': images, 'files': files, 'toolPackages': provenance, 'onlineInstallerSha256': files['install-microi.sh']['sha256']}
    write_json(package / 'manifest.json', manifest)
    archive_path = root / 'microi-offline-linux-x86_64.zip'
    add_sfx(archive_path, runtime, busybox)
    with zipfile.ZipFile(archive_path, 'a', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
        for name in sorted([*files, 'manifest.json']):
            archive.write(package / name, name)
    result = {'fileName': archive_path.name, 'bytes': archive_path.stat().st_size, 'sha256': sha(archive_path), 'manifestSha256': sha(package / 'manifest.json'), 'images': images}
    write_json(root / 'release.json', result)
    (root / (archive_path.name + '.sha256')).write_text(result['sha256'] + '  ' + archive_path.name + '\n', encoding='ascii', newline='\n')
    print(json.dumps(result, ensure_ascii=False, indent=2), flush=True)


if __name__ == '__main__':
    main()
