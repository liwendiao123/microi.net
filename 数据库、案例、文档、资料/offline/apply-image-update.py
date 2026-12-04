#!/usr/bin/env python3
"""在现有 Compose 项目中，仅使用经过校验的本地镜像更新吾码 API 和 Web。"""

import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile


PLATFORM = "linux/amd64"
IMAGE_ID = re.compile(r"sha256:[a-f0-9]{64}\Z")
SERVICE_IMAGE = {
    "api": re.compile(r"microi-api(?:-dev)?\Z"),
    "web": re.compile(r"microi-(?:web|client)(?:-dev)?\Z"),
}


def run(*command):
    return subprocess.check_output(command, text=True, encoding="utf-8").strip()


def read_package(archive):
    names = archive.namelist()
    expected = {"image-update.json", "apply-image-update.py", "images/api.tar.gz", "images/web.tar.gz"}
    if set(names) != expected or len(names) != len(expected) or archive.getinfo("image-update.json").file_size > 16384:
        raise ValueError("ZIP 的文件清单不符合吾码镜像更新协议")
    result = json.loads(archive.read("image-update.json"))
    images = result.get("images")
    version = result.get("version", "")
    if (result.get("schema") != 1 or result.get("platform") != PLATFORM
            or not re.fullmatch(r"\d+\.\d+\.\d+", version) or not isinstance(images, dict)
            or set(images) != set(SERVICE_IMAGE)):
        raise ValueError("ZIP 的版本、平台或镜像清单无效")
    for kind, image in images.items():
        archive_path = f"images/{kind}.tar.gz"
        if (image.get("image") != f"registry.cn-hangzhou.aliyuncs.com/microios/microi-{kind}:v{version}"
                or image.get("archive") != archive_path
                or image.get("bytes") != archive.getinfo(archive_path).file_size
                or type(image.get("unpackedBytes")) is not int or image["unpackedBytes"] <= 0
                or not IMAGE_ID.fullmatch(image.get("digest", ""))
                or not IMAGE_ID.fullmatch(image.get("imageId", ""))
                or not re.fullmatch(r"[a-f0-9]{64}", image.get("sha256", ""))):
            raise ValueError(f"ZIP 内 {kind} 的镜像身份或长度无效")
    return result


def stage_images(archive, images, directory):
    for image in images.values():
        path = directory / Path(image["archive"]).name
        with archive.open(image["archive"]) as source, path.open("xb") as target:
            shutil.copyfileobj(source, target, 1024 * 1024)
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != image["sha256"]:
                raise ValueError(f"镜像归档摘要不一致：{path.name}")


def service_names(config, overrides):
    definitions = config["services"]
    services = {}
    for kind, pattern in SERVICE_IMAGE.items():
        matches = []
        for name, definition in definitions.items():
            reference = definition.get("image", "").split("@")[0].rsplit("/", 1)[-1].split(":")[0]
            if pattern.fullmatch(reference) and (not overrides[kind] or overrides[kind] == name):
                matches.append(name)
        if len(matches) != 1:
            raise ValueError(f"未能唯一识别 {kind} 服务，请明确指定其 Compose 服务名")
        services[kind] = matches[0]
    if len(set(services.values())) != 2:
        raise ValueError("API 与 Web 必须是两个不同的服务")
    return services


def running_image(compose, project, service):
    ids = run(*compose, "ps", "-q", service).splitlines()
    if len(ids) != 1:
        raise ValueError(f"{service} 必须有且只有一个运行中的现有容器")
    container = json.loads(run("docker", "inspect", ids[0]))[0]
    labels = container["Config"]["Labels"]
    if (not container["State"]["Running"] or labels.get("com.docker.compose.project") != project
            or labels.get("com.docker.compose.service") != service or not IMAGE_ID.fullmatch(container["Image"])):
        raise ValueError(f"{service} 的运行标识与指定 Compose 项目不一致")
    return container["Image"]


def write_override(path, services, image_refs):
    # 只生成两个目标服务的镜像覆盖文件。已有 Compose 文件、部署参数和数据库挂载均由原项目读取。
    data = {"services": {service: {"image": image_refs[kind], "pull_policy": "never"}
                         for kind, service in services.items()}}
    before = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    if path.exists():
        if path.is_symlink() or path.read_text(encoding="utf-8") != before:
            raise ValueError(f"覆盖文件已有不同内容：{path}")
        return
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write(before)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def verify_http(api_url, web_url):
    for url in (api_url, web_url):
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("验收地址须使用现有部署的 HTTP(S) 地址")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(api_url, timeout=5) as response:
        facts = json.loads(response.read(131072))
        if facts.get("Code") != 1 or (facts.get("Data") or {}).get("Contract") != "microi-api-host/health-v1":
            raise ValueError("API 健康响应不符合平台契约")
    with opener.open(web_url, timeout=5) as response:
        body = response.read(262144).lower()
        if response.headers.get_content_type() != "text/html" or b"<script" not in body:
            raise ValueError("Web 入口没有返回前端页面")


@contextlib.contextmanager
def project_lock(directory, project):
    import fcntl

    with contextlib.ExitStack() as stack:
        lock_paths = [directory / f".microi-offline-{project}.lock"]
        panel_lock = Path("/microi/ops/data/controller.lock")
        if panel_lock.parent.is_dir():
            lock_paths.append(panel_lock)
        for path in lock_paths:
            handle = stack.enter_context(os.fdopen(os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600), "r+"))
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def apply(args, archive, manifest):
    files = [Path(file).resolve(strict=True) for file in args.compose_file]
    directory = files[0].parent
    project = args.project
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", project):
        raise ValueError("--project 必须是当前运行的 Compose 项目名")
    compose = ["docker", "compose", "--project-directory", str(directory), "-p", project]
    for file in files:
        compose.extend(("-f", str(file)))
    images = manifest["images"]
    with project_lock(directory, project):
        config = json.loads(run(*compose, "config", "--format", "json"))
        services = service_names(config, {"api": args.api_service, "web": args.web_service})
        running = {kind: running_image(compose, project, service) for kind, service in services.items()}
        verify_http(args.api_health_url, args.web_url)
        if shutil.disk_usage(directory).free < sum(item["bytes"] for item in images.values()):
            raise ValueError("编排目录所在文件系统空间不足")
        with tempfile.TemporaryDirectory(prefix=".microi-image-stage-", dir=directory) as temporary:
            stage = Path(temporary)
            stage_images(archive, images, stage)
            for image in images.values():
                run("docker", "image", "load", "-i", str(stage / Path(image["archive"]).name))
                observed = run("docker", "image", "inspect", "--format", "{{.Id}} {{.Os}}/{{.Architecture}}", image["image"])
                if observed != f"{image['imageId']} {PLATFORM}":
                    raise ValueError("本地导入的镜像 ID 或架构与发行清单不一致")

        for kind, service in services.items():
            if running_image(compose, project, service) != running[kind]:
                raise ValueError(f"{service} 在校验期间已被其它更新操作替换")
        base = directory / f"microi-offline-{project}-{manifest['version']}"
        override = base.with_suffix(base.suffix + ".override.json")
        rollback = base.with_suffix(base.suffix + ".rollback.json")
        if any(running[kind] != images[kind]["imageId"] for kind in running):
            # 保留开始时的运行镜像。API 可能已经升级数据库，探测失败时不能盲目切回旧 API。
            if not rollback.exists():
                write_override(rollback, services, running)
        # 镜像 ID 是本地 Docker 内容标识，避免同名标签修改后启动了不同字节。
        write_override(override, services, {kind: image["imageId"] for kind, image in images.items()})
        print(f"本次编排覆盖文件：{override}", flush=True)
        if rollback.exists():
            print(f"原镜像回退文件：{rollback}", flush=True)
        run(*compose, "-f", str(override), "up", "-d", "--no-deps", "--no-build", "--pull", "never", *services.values())

        for attempt in range(30):
            try:
                for kind, service in services.items():
                    if running_image(compose, project, service) != images[kind]["imageId"]:
                        raise ValueError(f"{service} 未使用预期镜像")
                verify_http(args.api_health_url, args.web_url)
                break
            except (OSError, ValueError, subprocess.CalledProcessError):
                if attempt == 29:
                    raise
                time.sleep(2)
        print(json.dumps({"updated": True, "version": manifest["version"], "project": project,
                          "services": services, "images": {kind: item["imageId"] for kind, item in images.items()}},
                         ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("--compose-file", action="append", default=[])
    parser.add_argument("--project")
    parser.add_argument("--api-service")
    parser.add_argument("--web-service")
    parser.add_argument("--api-health-url")
    parser.add_argument("--web-url")
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    try:
        with zipfile.ZipFile(args.zip) as archive:
            manifest = read_package(archive)
            if args.verify_only:
                for image in manifest["images"].values():
                    with archive.open(image["archive"]) as stream:
                        if hashlib.file_digest(stream, "sha256").hexdigest() != image["sha256"]:
                            raise ValueError("ZIP 内镜像归档摘要不一致")
                print(json.dumps({"verified": True, "version": manifest["version"], "platform": PLATFORM}))
                return
            if not (args.compose_file and args.project and args.api_health_url and args.web_url):
                parser.error("更新需要 --compose-file、--project、--api-health-url 和 --web-url")
            if not sys.platform.startswith("linux"):
                raise ValueError("更新须在现有 Linux Docker 宿主执行")
            if run("docker", "info", "--format", "{{.OSType}}/{{.Architecture}}") not in {
                PLATFORM, "linux/x86_64",
            }:
                raise ValueError("目标 Docker 架构必须是 Linux x86_64")
            apply(args, archive, manifest)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as exc:
        print(f"吾码离线更新失败：{exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
