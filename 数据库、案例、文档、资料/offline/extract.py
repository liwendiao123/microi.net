#!/usr/bin/env python3
"""普通解压入口的运行时恢复。拒绝绝对路径、设备、越界链接与链接覆盖。"""
import posixpath
from pathlib import Path, PurePosixPath
import sys
import tarfile


def extract(archive, destination):
    destination = Path(destination).resolve(strict=True)
    with tarfile.open(archive) as stream:
        members = stream.getmembers()
        for member in members:
            name = PurePosixPath(member.name)
            if name.is_absolute() or '..' in name.parts or not (member.isfile() or member.isdir() or member.issym() or member.islnk()):
                raise ValueError('不安全的运行时归档成员')
            if member.issym() or member.islnk():
                joined = posixpath.normpath(posixpath.join(str(name.parent) if member.issym() else '', member.linkname))
                if joined.startswith('/') or joined == '..' or joined.startswith('../'):
                    raise ValueError('运行时链接越界')
        stream.extractall(destination, members=members, filter='data')


if __name__ == '__main__':
    extract(sys.argv[1], sys.argv[2])
