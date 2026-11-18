"""Read a docker image save archive without extracting paths or creating containers."""
import gzip
import hashlib
import json
import re
import sys
import tarfile


def safe_name(name):
    if name.startswith("/") or "\\" in name or "\0" in name:
        raise ValueError("Unsafe image archive path")
    parts = [part for part in name.split("/") if part not in ("", ".")]
    if ".." in parts:
        raise ValueError("Unsafe image archive path")
    return "/".join(parts)


class DigestReader:
    def __init__(self, source):
        self.source = source
        self.digest = hashlib.sha256()

    def read(self, size=-1):
        if size < 0:
            raise ValueError("Unbounded image layer read")
        data = self.source.read(size)
        self.digest.update(data)
        return data


def describe(source, size):
    if not 0 < size <= 64 * 1024 * 1024:
        raise ValueError("Invalid image DLL size")
    sha, md5, count = hashlib.sha256(), hashlib.md5(), 0
    while True:
        data = source.read(1024 * 1024)
        if not data:
            break
        sha.update(data)
        md5.update(data)
        count += len(data)
    if count != size:
        raise ValueError("Truncated image DLL")
    return {"bytes": count, "sha256": sha.hexdigest(), "md5": md5.hexdigest()}


def inspect_image(filename, image_id, dll_names, configuration=False, client_files=None, config_only=False):
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", image_id):
        raise ValueError("Invalid immutable Docker image ID")
    # 配置验证只开放固定安全模板，不把通用任意文件读取能力暴露给发布入口。
    valid_names = dll_names == ["appsettings.json"] if configuration else (
        bool(dll_names) and len(set(dll_names)) == len(dll_names) and all(
            re.fullmatch(r"[A-Za-z0-9_.-]+\.dll", name) for name in dll_names
        )
    )
    if client_files is None:
        if not valid_names and not config_only:
            raise ValueError("Invalid required DLL names")
        targets = {"app/" + name: name for name in dll_names}
    else:
        if not isinstance(client_files, dict) or not 2 <= len(client_files) <= 50000:
            raise ValueError("Invalid PC artifact manifest")
        if "dist/index.html" not in client_files or "default.conf" not in client_files:
            raise ValueError("PC artifact lacks its entry or Nginx configuration")
        targets = {"etc/nginx/conf.d/default.conf": "default.conf"}
        for name, digest in client_files.items():
            if safe_name(name) != name or not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
                raise ValueError("Invalid PC artifact file or digest")
            if name == "default.conf":
                continue
            if not name.startswith("dist/"):
                raise ValueError("Unexpected PC artifact logical path")
            targets["usr/share/nginx/html/" + name[5:]] = name
    ancestors = set()
    for target in targets:
        parent = target.rpartition("/")[0]
        while parent:
            ancestors.add(parent)
            parent = parent.rpartition("/")[0]
    state = {}
    extra_web_files = set()
    # Nginx 基础镜像的标准错误页不属于吾码编译产物。
    web_root = "usr/share/nginx/html/"
    stock_error_page = web_root + "50x.html"
    with tarfile.open(filename, "r:*") as archive:
        entries = {}
        for entry in archive:
            name = safe_name(entry.name)
            if name in entries:
                raise ValueError("Duplicate image archive entry: " + name)
            entries[name] = entry

        def entry_stream(name):
            entry = entries.get(safe_name(name))
            if entry is None or not entry.isfile():
                raise ValueError("Missing or linked image archive entry: " + name)
            return archive.extractfile(entry), entry.size

        def small_entry(name, limit):
            stream, size = entry_stream(name)
            if not 0 < size <= limit:
                raise ValueError("Invalid image metadata size")
            with stream:
                data = stream.read(limit + 1)
            if len(data) != size:
                raise ValueError("Truncated image metadata")
            return data

        manifest = json.loads(small_entry("manifest.json", 1024 * 1024))
        if not isinstance(manifest, list) or len(manifest) != 1:
            raise ValueError("Expected one immutable image in Docker save archive")
        image = manifest[0]
        config_bytes = small_entry(image["Config"], 16 * 1024 * 1024)
        config_id = "sha256:" + hashlib.sha256(config_bytes).hexdigest()
        if config_id != image_id:
            # Buildx 直载时若无 config.digest 标注，从同一不可变 OCI 清单回读绑定。
            manifest_path = "blobs/sha256/" + image_id.split(":", 1)[1]
            if manifest_path not in entries:
                raise ValueError("Docker config digest differs from immutable image ID and no matching OCI manifest exists")
            oci_manifest_bytes = small_entry(manifest_path, 1024 * 1024)
            if "sha256:" + hashlib.sha256(oci_manifest_bytes).hexdigest() != image_id:
                raise ValueError("Docker OCI manifest digest differs from immutable image ID")
            index = json.loads(small_entry("index.json", 1024 * 1024))
            oci_manifest = json.loads(oci_manifest_bytes)
            if not any(entry.get("digest") == image_id for entry in index["manifests"]) or \
                    oci_manifest["config"]["digest"] != config_id or \
                    ["blobs/sha256/" + item["digest"].split(":", 1)[1] for item in oci_manifest["layers"]] != image["Layers"]:
                raise ValueError("Docker OCI image config or layer list differs from immutable image manifest")
        if config_only:
            return {"imageId": image_id, "configId": config_id}
        config = json.loads(config_bytes)
        layers, diff_ids = image["Layers"], config["rootfs"]["diff_ids"]
        if config["rootfs"].get("type") != "layers" or not layers or len(layers) != len(diff_ids):
            raise ValueError("Docker layer inventory differs from image config")
        for layer_name, diff_id in zip(layers, diff_ids):
            raw, _ = entry_stream(layer_name)
            with raw:
                magic = raw.read(2)
                raw.seek(0)
                source = gzip.GzipFile(fileobj=raw) if magic == b"\x1f\x8b" else raw
                reader = DigestReader(source)
                updates, removals, seen = {}, set(), set()
                extra_updates, extra_removals = set(), set()
                with tarfile.open(fileobj=reader, mode="r|") as layer:
                    for member in layer:
                        name = safe_name(member.name)
                        parent, _, basename = name.rpartition("/")
                        affected = set()
                        if basename == ".wh..wh..opq":
                            affected = {target for target in targets if not parent or target.startswith(parent + "/")}
                            extra_removals.update(target for target in extra_web_files if not parent or target.startswith(parent + "/"))
                        elif basename.startswith(".wh."):
                            removed = (parent + "/" if parent else "") + basename[4:]
                            affected = {target for target in targets if target == removed or target.startswith(removed + "/")}
                            extra_removals.update(target for target in extra_web_files if target == removed or target.startswith(removed + "/"))
                        if affected:
                            if not member.isfile() or member.size != 0:
                                raise ValueError("Invalid relevant Docker whiteout")
                            removals.update(affected)
                            continue
                        if name not in ancestors and name not in targets:
                            if client_files is not None and name.startswith(web_root) and not member.isdir():
                                if name != stock_error_page or not member.isfile():
                                    extra_updates.add(name)
                            # 拒收把预期文件替换成目录的镜像，即使 TAR 没有显式目录项。
                            ancestor = name.rpartition("/")[0]
                            while ancestor and ancestor not in targets:
                                ancestor = ancestor.rpartition("/")[0]
                            if ancestor:
                                raise ValueError("Image file is used as a directory: " + ancestor)
                            continue
                        if member.issym() or member.islnk():
                            raise ValueError(("Linked image DLL or ancestor: " if client_files is None else
                                              "Linked PC image file or ancestor: ") + name)
                        if name in ancestors:
                            if not member.isdir():
                                raise ValueError("Image file ancestor is not a directory: " + name)
                            continue
                        if name in seen:
                            raise ValueError("Duplicate DLL in image layer: " + name)
                        seen.add(name)
                        if not member.isfile():
                            raise ValueError("Image DLL is not a regular file: " + name)
                        with layer.extractfile(member) as stream:
                            if client_files is None:
                                updates[name] = describe(stream, member.size)
                            else:
                                file_hash = hashlib.sha256()
                                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                                    file_hash.update(chunk)
                                updates[name] = {"sha256": file_hash.hexdigest()}
                # tarfile stops at the tar EOF blocks; diff_id covers every uncompressed byte.
                while reader.read(1024 * 1024):
                    pass
                if "sha256:" + reader.digest.hexdigest() != diff_id:
                    raise ValueError("Docker layer digest differs from image config")
                if source is not raw:
                    source.close()
                # Whiteouts affect lower layers, never files added alongside them.
                for target in removals:
                    state.pop(target, None)
                state.update(updates)
                extra_web_files.difference_update(extra_removals)
                extra_web_files.update(extra_updates)
        missing = [name for target, name in targets.items() if target not in state]
        if client_files is not None:
            mismatches = [
                name for target, name in targets.items()
                if target in state and state[target]["sha256"] != client_files[name]
            ]
            if missing or mismatches or extra_web_files:
                extra = sorted(name[len(web_root):] for name in extra_web_files)
                detail = ", ".join((missing + mismatches + extra)[:5])
                raise ValueError(f"PC image differs from frozen artifact ({len(missing)} missing, {len(mismatches)} changed, {len(extra)} extra): {detail}")
            return {"imageId": image_id, "configId": config_id, "filesVerified": len(targets)}
        if missing:
            raise ValueError("Missing final image DLLs: " + ", ".join(missing))
        return {"imageId": image_id, "dlls": {name: state[target] for target, name in targets.items()}}


if __name__ == "__main__":
    try:
        if len(sys.argv) > 4 and sys.argv[4:] != ["--configuration"]:
            raise ValueError("Unknown static image inspection option")
        if sys.argv[3] == "--client-stdin" and len(sys.argv) == 4:
            # Node supplies UTF-8 JSON even when Windows' interactive code page is different.
            print(json.dumps(inspect_image(sys.argv[1], sys.argv[2], [], client_files=json.load(sys.stdin.buffer))))
        elif sys.argv[3] == "--config-only" and len(sys.argv) == 4:
            print(json.dumps(inspect_image(sys.argv[1], sys.argv[2], [], config_only=True)))
        else:
            print(json.dumps(inspect_image(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), len(sys.argv) > 4)))
    except Exception as error:
        print("Static Docker DLL verification failed: " + str(error), file=sys.stderr)
        sys.exit(1)
