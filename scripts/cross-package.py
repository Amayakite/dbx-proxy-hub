"""Cross-build unsigned DBX candidates with strict release inputs.
Requires Go, Python 3.9+ and the SDK shipped in @dbx-app/plugin-cli 0.1.11.
"""

import argparse
import hashlib
import json
import os
import pathlib
import subprocess
import tempfile
import zipfile

root = pathlib.Path(__file__).resolve().parents[1]


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


TARGETS = ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64", "windows-x64"]
ASSETS = [
    "ui/index.html",
    "assets/plugin.svg",
    "assets/licenses/Apache-2.0.txt",
    "assets/licenses/go-LICENSE.txt",
    "assets/licenses/go-yaml-LICENSE.txt",
    "assets/licenses/go-yaml-NOTICE.txt",
    "assets/licenses/NOTICE.txt",
]


def package(target, out):
    platform, arch = target.split("-")
    if target not in TARGETS:
        raise ValueError("Unsupported target")
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    name = manifest["id"] + "-" + manifest["version"] + "-" + target
    base = manifest["entrypoints"]["backend"]["executable"].split("/")[-1]
    exe = f"bin/{target}/{base}" + (".exe" if platform == "windows" else "")
    manifest["entrypoints"]["backend"]["executable"] = exe
    files = {"manifest.json": json.dumps(manifest, indent=2, ensure_ascii=False).encode()}
    for name_in_package in ASSETS:
        files[name_in_package] = (root / name_in_package).read_bytes()
    with tempfile.TemporaryDirectory() as temp:
        tmp = pathlib.Path(temp)
        env = dict(
            os.environ,
            GOOS=platform,
            GOARCH={"x64": "amd64", "arm64": "arm64"}[arch],
            CGO_ENABLED="0",
            GOWORK="off",
        )
        # Keep the relative replace in go.mod. An absolute SDK path is embedded
        # in Go module metadata even when compiling with -trimpath.
        run(
            "go",
            "build",
            "-trimpath",
            "-buildvcs=false",
            "-mod=readonly",
            "-o",
            str(tmp / "plugin"),
            ".",
            cwd=root / "backend",
            env=env,
        )
        files[exe] = (tmp / "plugin").read_bytes()
        if str(root).encode() in files[exe] or str(pathlib.Path.home()).encode() + b"/" in files[exe]:
            raise RuntimeError("Local directory leaked into the native executable")
    files["checksums.json"] = json.dumps(
        {"algorithm": "sha256", "files": {k: digest(v) for k, v in files.items()}},
        sort_keys=True,
        indent=2,
    ).encode()
    output = out / (name + ".dbxp")
    with zipfile.ZipFile(output, "w") as z:
        for key in sorted(files):
            info = zipfile.ZipInfo(key)
            info.create_system = 3
            info.external_attr = (0o100755 if key == exe else 0o100644) << 16
            z.writestr(info, files[key], zipfile.ZIP_DEFLATED, compresslevel=6)
    artifact = dict(
        target=target, url=output.name, sha256=digest(output.read_bytes()), size=output.stat().st_size
    )
    (out / (name + ".artifact.json")).write_text(json.dumps(artifact, indent=2) + "\n")
    print(target, artifact["sha256"], artifact["size"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("targets", nargs="*", help="Build only these targets (default all five)")
    opts = parser.parse_args()
    sdk = root / "node_modules/@dbx-app/plugin-cli/sdk-root/plugins/sdk/go/dbx-plugin-sdk"
    if not (sdk / "sdk.go").is_file():
        parser.error("Run npm ci first")
    out = root / "dist"
    out.mkdir(exist_ok=True)
    run("node", "scripts/build-ui.mjs", cwd=root)
    for target in opts.targets or TARGETS:
        package(target, out)
