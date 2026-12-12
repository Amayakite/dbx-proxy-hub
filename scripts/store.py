"""Verify unsigned release candidates, then write their DBX Store PR files."""

import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist"
PR = ROOT / "store-pr"
TARGETS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "windows-x64"]


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(manifest, target):
    pid, version = manifest["id"], manifest["version"]
    stem = f"{pid}-{version}-{target}"
    pkg = OUT / (stem + ".dbxp")
    raw = pkg.read_bytes()
    actual = dict(target=target, url=pkg.name, sha256=digest(raw), size=len(raw))
    metadata = json.loads((OUT / (stem + ".artifact.json")).read_bytes())
    require(
        all(metadata.get(k) == v for k, v in actual.items()), "Artifact differs from package " + target
    )
    with zipfile.ZipFile(pkg) as z:
        candidate = json.loads(z.read("manifest.json"))
        exe = "bin/" + target + "/proxy-hub" + (".exe" if target.startswith("windows-") else "")
        require(candidate["entrypoints"]["backend"]["executable"] == exe, "Unexpected executable")
        candidate["entrypoints"] = {
            **candidate["entrypoints"],
            "backend": manifest["entrypoints"]["backend"],
        }
        require(candidate == manifest, "Manifest mismatch for " + target)
        checksums = json.loads(z.read("checksums.json"))
        require(checksums["algorithm"] == "sha256", "Unsupported digest")
        files = checksums["files"]
        require(
            sorted(z.namelist()) == sorted([*files, "checksums.json"]), "Unlisted or duplicate files"
        )
        require("signature.json" not in files, "Store candidates must be unsigned")
        require(
            {exe, "ui/index.html", "manifest.json", "assets/plugin.svg"}.issubset(files), "Missing files"
        )
        for name, expected in files.items():
            require(
                name in (exe, "ui/index.html", "manifest.json", "assets/plugin.svg")
                or name.startswith("assets/licenses/")
                and Path(name).suffix == ".txt",
                "Unexpected package file",
            )
            require(".." not in name and "\\" not in name, "Unsafe file name")
            content = z.read(name)
            require(digest(content) == expected, "Invalid checksum for " + name)
            if name not in ("manifest.json", exe):
                require(content == (ROOT / name).read_bytes(), "Package asset out of date " + name)
            require(
                not any(
                    prefix in content
                    for prefix in (b"/Users/", b"/private/var/folders/", str(ROOT).encode())
                ),
                "Private build path detected",
            )
    return actual


def build():
    manifest = json.loads((ROOT / "manifest.json").read_bytes())
    manifest_fields = ("id", "name", "description", "publisher", "version", "permissions")
    identity = {k: manifest[k] for k in manifest_fields}
    version = identity["version"]
    require(
        json.loads((ROOT / "package.json").read_bytes())["version"] == version, "npm version mismatch"
    )
    require(
        f'const version = "{version}"' in (ROOT / "backend/model.go").read_text(), "Go version mismatch"
    )
    repo = manifest["homepage"]
    tag = "v" + version
    artifacts = [verify(manifest, target) for target in TARGETS]
    (OUT / "release-candidates.json").write_bytes(encode(dict(plugin=identity, artifacts=artifacts)))
    targets = [
        {**item, "url": repo + "/releases/download/" + tag + "/" + item["url"]} for item in artifacts
    ]
    zh = manifest["localizations"]["zh-CN"]
    candidate = dict(
        schemaVersion=1,
        **identity,
        source=repo + "/tree/" + tag,
        homepage=repo,
        license="Apache-2.0",
        tags=["proxy", "database", "network", "mcp"],
        icon=repo.replace("github.com", "raw.githubusercontent.com") + "/" + tag + "/assets/plugin.svg",
        localizations={"zh-CN": {"name": zh["name"], "description": zh["description"]}},
        releaseNotes="Initial workbench, proxy routes, subscription import and optional persistent companion.",
        targets=targets,
    )
    publisher = dict(id=identity["publisher"], name="Amayakite", status="unverified")
    paths = {
        f"publishers/{publisher['id']}.json": publisher,
        f"candidates/{identity['id']}.json": candidate,
    }
    with zipfile.ZipFile(OUT / "store-pr.zip", "w") as z:
        for name, obj in paths.items():
            p = PR / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(encode(obj))
            z.writestr(zipfile.ZipInfo(name), encode(obj))
            print("Prepared", name)
    names = [item["url"] for item in artifacts] + ["release-candidates.json", "store-pr.zip"]
    (OUT / "SHA256SUMS").write_text("".join(f"{digest((OUT / n).read_bytes())}  {n}\n" for n in names))


if __name__ == "__main__":
    build()
