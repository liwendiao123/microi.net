import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile


SCRIPT = Path(__file__).resolve().parents[1] / "offline" / "apply-image-update.py"
SPEC = importlib.util.spec_from_file_location("offline_image_update", SCRIPT)
UPDATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(UPDATE)


def package():
    stream = io.BytesIO()
    version = "9.4.0"
    images = {}
    with zipfile.ZipFile(stream, "w") as archive:
        for index, kind in enumerate(("api", "web")):
            data = f"fixture-{kind}".encode()
            path = f"images/{kind}.tar.gz"
            images[kind] = {
                "image": f"registry.cn-hangzhou.aliyuncs.com/microios/microi-{kind}:v{version}",
                "digest": "sha256:" + str(index) * 64,
                "imageId": "sha256:" + str(index + 2) * 64,
                "archive": path,
                "bytes": len(data),
                "unpackedBytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
            archive.writestr(path, data)
        archive.writestr("apply-image-update.py", "")
        archive.writestr("image-update.json", json.dumps({
            "version": version, "images": images, "schema": 1, "platform": "linux/amd64",
        }))
    return stream


class ImageUpdateTests(unittest.TestCase):
    def test_zip_rejects_a_third_image(self):
        stream = package()
        with zipfile.ZipFile(stream, "a") as archive:
            archive.writestr("images/database.tar.gz", b"database")
        with zipfile.ZipFile(stream) as archive, self.assertRaisesRegex(ValueError, "文件清单"):
            UPDATE.read_package(archive)

    def test_stage_verifies_payload_with_same_length(self):
        with zipfile.ZipFile(package()) as archive, tempfile.TemporaryDirectory() as directory:
            metadata = UPDATE.read_package(archive)
            metadata["images"]["web"]["sha256"] = "a" * 64
            with self.assertRaisesRegex(ValueError, "摘要不一致"):
                UPDATE.stage_images(archive, metadata["images"], Path(directory))

    def test_addresses_and_service_names_preserve_existing_network_configuration(self):
        settings = {"services": {
            "custom-api": {"image": "registry.example/microi-api:latest", "ports": ["1234:80"]},
            "custom-web": {"image": "registry.example/microi-client-dev:latest", "ports": ["4321:80"]},
            "database": {"image": "registry.example/mysql:latest"},
        }}
        self.assertEqual(UPDATE.service_names(settings, {"api": None, "web": None}),
                         {"api": "custom-api", "web": "custom-web"})
        with self.assertRaises(ValueError):
            UPDATE.service_names(settings, {"api": "database", "web": "custom-web"})

    def test_update_uses_only_original_project_and_never_pulls_dependencies(self):
        with zipfile.ZipFile(package()) as archive, tempfile.TemporaryDirectory() as directory:
            manifest = UPDATE.read_package(archive)
            root = Path(directory)
            compose_file = root / "docker-compose.yml"
            compose_file.write_text("services: {}", encoding="ascii")
            calls = []
            changed = False
            args = type("Args", (), dict(
                compose_file=[str(compose_file)], project="existing", api_service=None, web_service=None,
                api_health_url="http://127.0.0.1:1234/api/Diagnostics/health", web_url="http://127.0.0.1:4321/",
            ))()
            old_ids = {"custom-api": "sha256:" + "4" * 64, "custom-web": "sha256:" + "5" * 64}
            new_ids = {f"custom-{kind}": row["imageId"] for kind, row in manifest["images"].items()}

            def shell(*command):
                nonlocal changed
                calls.append(command)
                if "config" in command:
                    return json.dumps({"services": {
                        "custom-api": {"image": "registry.example/microi-api:latest"},
                        "custom-web": {"image": "registry.example/microi-web:latest"},
                        "database": {"image": "registry.example/mysql:latest"},
                    }})
                if command[1:3] == ("image", "inspect"):
                    return next(f'{item["imageId"]} linux/amd64' for item in manifest["images"].values() if item["image"] == command[-1])
                if "up" in command:
                    changed = True
                return ""

            @UPDATE.contextlib.contextmanager
            def lock(*unused):
                yield

            with patch.object(UPDATE, "run", shell), patch.object(UPDATE, "project_lock", lock), \
                    patch.object(UPDATE, "verify_http"), patch.object(UPDATE, "running_image",
                        side_effect=lambda _compose, _project, service: (new_ids if changed else old_ids)[service]):
                UPDATE.apply(args, archive, manifest)
            up, = (call for call in calls if "up" in call)
            self.assertEqual(up[-8:], ("up", "-d", "--no-deps", "--no-build", "--pull", "never", "custom-api", "custom-web"))
            self.assertEqual(compose_file.read_text(), "services: {}")
            for file in root.glob("*.json"):
                self.assertEqual(set(json.loads(file.read_text())["services"]), {"custom-api", "custom-web"})


if __name__ == "__main__":
    unittest.main()
