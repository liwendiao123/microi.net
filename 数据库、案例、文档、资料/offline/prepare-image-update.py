#!/usr/bin/env python3
"""将正式发布的 API 和 Web 镜像制成已有部署可用的离线更新包。"""

import argparse
import re
from pathlib import Path
import zipfile

from prepare import Registry, save_image, sha, write_json


REGISTRY = "registry.cn-hangzhou.aliyuncs.com/microios"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True, help="已正式发布的三段版本，例如 9.4.0")
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"\d+\.\d+\.\d+", args.version):
        parser.error("--version 必须是三段正式版本号")

    output = args.output_dir.resolve()
    cache = output / "cache"
    images = output / "images"
    cache.mkdir(parents=True, exist_ok=True)
    images.mkdir(exist_ok=True)
    manifest = {"schema": 1, "platform": "linux/amd64", "version": args.version, "images": {}}

    # 先固定两份发布清单，后续下载使用相同摘要。更新包使用不可变版本，避免两个 latest 跨批次。
    references = {kind: f"{REGISTRY}/microi-{kind}:v{args.version}" for kind in ("api", "web")}
    pinned = {kind: Registry(image).manifest(f"v{args.version}")[0] for kind, image in references.items()}
    for kind, image in references.items():
        manifest["images"][kind] = save_image(image, images / f"{kind}.tar.gz", cache, pinned[kind])

    manifest_path = output / "image-update.json"
    write_json(manifest_path, manifest)
    package = output / f"microi-image-update-{args.version}-linux-amd64.zip"
    temporary = package.with_suffix(".partial")
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
            archive.write(manifest_path, manifest_path.name)
            archive.write(Path(__file__).with_name("apply-image-update.py"), "apply-image-update.py")
            for kind in references:
                archive.write(images / f"{kind}.tar.gz", f"images/{kind}.tar.gz")
        temporary.replace(package)
    finally:
        temporary.unlink(missing_ok=True)
    package.with_suffix(".zip.sha256").write_text(f"{sha(package)}  {package.name}\n", encoding="ascii")
    print(package, flush=True)


if __name__ == "__main__":
    main()
