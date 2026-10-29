#!/usr/bin/env python3
"""在产生宿主机/数据库副作用前核对包正文、全部资产和精确镜像身份。"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile


def image_matches(docker, row):
    inspected = subprocess.run([docker, 'image', 'inspect', row['image']], capture_output=True, text=True)
    if inspected.returncode:
        return None
    current = json.loads(inspected.stdout)[0]
    if current.get('Os') != 'linux' or current.get('Architecture') != 'amd64':
        return False
    # Docker 29 containerd image store 的 Id 是 manifest digest，classic store 则是 config ID。
    # 两者都只接受从已验签 Registry 清单取得的不可变身份。
    if current['Id'] in (row['imageId'], row['digest']):
        return True
    # legacy docker-save 导入新 store 可能重建 manifest；流式回读原 config 的真实字节，
    # 不把重新打包后的 manifest digest 或 RepoTag 当成内容一致的证明。
    expected = row['imageId'].removeprefix('sha256:')
    found = False
    process = subprocess.Popen([docker, 'image', 'save', row['image']], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        with tarfile.open(fileobj=process.stdout, mode='r|') as archive:
            for member in archive:
                if member.isfile() and Path(member.name).name in (expected, expected + '.json') and member.size <= 4 * 1024 * 1024:
                    raw = archive.extractfile(member).read()
                    config = json.loads(raw)
                    found = hashlib.sha256(raw).hexdigest() == expected and config.get('os') == 'linux' and config.get('architecture') == 'amd64' and config['rootfs']['diff_ids'] == current['RootFS']['Layers']
        # 读完 tar 结束后的填充；避免子进程因仍有输出而卡在 wait。
        while process.stdout.read(1024 * 1024):
            pass
        return found and process.wait() == 0
    finally:
        process.stdout.close()
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)


def verify(root):
    root = Path(root).resolve(strict=True)
    manifest = json.loads((root / 'manifest.json').read_text())
    if manifest.get('schema') != 1 or manifest.get('architecture') != 'x86_64':
        raise ValueError('不支持的离线包格式/架构')
    for name, expected in manifest['files'].items():
        path = root / name
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
            raise ValueError('离线包文件越界/缺失: ' + name)
        with path.open('rb') as stream:
            actual = hashlib.file_digest(stream, 'sha256').hexdigest()
        if path.stat().st_size != expected['bytes'] or actual != expected['sha256']:
            raise ValueError('离线包文件损坏: ' + name)
    print('Microi：离线包全部文件 SHA-256 / 大小校验通过。')
    return manifest


if __name__ == '__main__':
    verify(sys.argv[1])
