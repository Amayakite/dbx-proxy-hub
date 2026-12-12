"""Prepare a new local DBX/companion runtime. No existing DBX configuration is read."""

import argparse
import base64
import hashlib
import io
import json
import os
import platform
import secrets
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUN = ROOT / "runtime"
MANIFEST = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
PID = MANIFEST["id"]
VERSION = MANIFEST["version"]
ARCH = {"x86_64": "x64", "amd64": "x64", "aarch64": "arm64", "arm64": "arm64"}.get(
    platform.machine().lower()
)
ENGINE = "1.14.4"
ENGINE_SHA = {
    "x64": "699a1b510aa4396b2176d32d1181920399ebf1e267835da6f3b598d0f7c24968",
    "arm64": "436441f76ee2f7fe21b5b2d426d3cb261a480455a704865789ad533e4273ec26",
}
MCP = "0.4.151"
MCP_SHA = {
    "x64": "M3nLUNikydVGN8sotxtwoH8WG9UciQQIT/ZtxPIGtX0uVJkNs/tr1zZF2s35Khp4Hj8p+7YRja8WH5KKfdM//g==",
    "arm64": "Ulz9Kk3zTyhcr4FYPaNBEZGyzUCI6iHN+hReSDx+7CC8SW5YeEaarD9ZPcAe2AOvsYtC6OCwDrsVdRrLs5CoXA==",
}


CLI_SHA = {
    "x64": "uYgxm7BWs0dFp1qtHWtCdqbVAVgFpIoWrm/ClbkvwAsmBToUP5QG6ky94GDEV6jpQUjhyEQBaZYl+yr+u0lpOA==",
    "arm64": "lQ7fDx/lmFW3VVIsBFpUrrfTinvPYpzYMZtpNzE6N5ckKJ+8Oy+0w8Nw6cYDbBR4P0XC43yPQGltO02Y7lmq0Q==",
}


def bundle(url, expected, digest, member, output):
    archive = RUN / url.rsplit("/", 1)[-1]
    if archive.exists():
        blob = archive.read_bytes()
    else:
        print("Downloading", archive.name, flush=True)
        with urllib.request.urlopen(url, timeout=90) as resp:
            if not resp.url.startswith("https://"):
                raise ValueError("HTTPS required")
            blob = resp.read(100 << 20)
    if digest(blob) != expected:
        raise ValueError("Digest mismatch for " + archive.name)
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as z:
        entry = z.getmember(member)
        if not entry.isfile() or entry.size > (250 << 20):
            raise ValueError("Unexpected executable in " + archive.name)
        output.write_bytes(z.extractfile(entry).read())
        output.chmod(0o755)


def get_engine():
    suffix = {"x64": "amd64", "arm64": "arm64"}[ARCH]
    name = f"sing-box-{ENGINE}-linux-{suffix}"
    bundle(
        f"https://github.com/SagerNet/sing-box/releases/download/v{ENGINE}/{name}.tar.gz",
        ENGINE_SHA[ARCH],
        lambda data: hashlib.sha256(data).hexdigest(),
        name + "/sing-box",
        RUN / "sing-box",
    )


def get_mcp():
    name = f"mcp-linux-{ARCH}-gnu"
    bundle(
        f"https://registry.npmjs.org/@dbx-app/{name}/-/{name}-{MCP}.tgz",
        MCP_SHA[ARCH],
        lambda data: base64.b64encode(hashlib.sha512(data).digest()).decode(),
        "package/bin/dbx-mcp",
        RUN / "dbx-mcp",
    )


def get_cli():
    name = f"cli-linux-{ARCH}-gnu"
    bundle(
        f"https://registry.npmjs.org/@dbx-app/{name}/-/{name}-{MCP}.tgz",
        CLI_SHA[ARCH],
        lambda data: base64.b64encode(hashlib.sha512(data).digest()).decode(),
        "package/bin/dbx",
        RUN / "dbx-cli",
    )


def prepare(package, expected, port, lab=False):
    if not ARCH or platform.system() != "Linux":
        raise ValueError("Run on a Linux x64 or arm64 Docker host")
    if not 1024 <= port <= 65535:
        raise ValueError("Invalid loopback port")
    os.umask(0o077)
    RUN.mkdir(mode=0o700, exist_ok=True)
    if RUN.is_symlink() or RUN.stat().st_mode & 0o077:
        raise ValueError("Use a private runtime directory (0700)")
    for entry in ("hub", "dbx", "login.env", "proxy-hub", "sing-box", "dbx-mcp", "dbx-cli"):
        if (RUN / entry).exists() or (RUN / entry).is_symlink():
            raise ValueError("Use a new directory. Existing runtime detected.")
    raw = Path(package).read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected.lower():
        raise ValueError("Package digest does not match --sha256")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        exe = f"bin/linux-{ARCH}/proxy-hub"
        if (
            manifest["id"] != PID
            or manifest["version"] != VERSION
            or manifest["entrypoints"]["backend"]["executable"] != exe
        ):
            raise ValueError("Wrong plugin, version or platform")
        if archive.getinfo(exe).file_size > (80 << 20):
            raise ValueError("Unexpected executable size")
        binary = archive.read(exe)
        if (
            json.loads(archive.read("checksums.json"))["files"][exe]
            != hashlib.sha256(binary).hexdigest()
        ):
            raise ValueError("Executable checksum mismatch")
    get_engine()
    if lab:
        get_mcp()
        get_cli()
    for name in ("hub", "dbx"):
        (RUN / name).mkdir(mode=0o700)
    (RUN / "hub/companion").write_text("1\n")
    (RUN / "proxy-hub").write_bytes(binary)
    (RUN / "proxy-hub").chmod(0o755)
    (RUN / "plugin.dbxp").write_bytes(raw)
    (RUN / "login.env").write_text(
        "DBX_PASSWORD="
        + secrets.token_hex(24)
        + "\n"
        + (
            "DBX_WEB_MCP_TOKEN=" + secrets.token_hex(32) + "\n"
            f"DBX_WEB_MCP_ALLOWED_HOSTS=127.0.0.1:{port}\n"
            if lab
            else ""
        )
    )
    (RUN / "compose.env").write_text(f"WEB_PORT={port}\n")
    print("Prepared a private runtime. DBX sign-in details are in runtime/login.env.")


def options(parser):
    parser.add_argument("package", type=Path, help="Verified .dbxp for this Linux architecture")
    parser.add_argument(
        "--sha256", required=True, help="Expected SHA-256 from your trusted build or release"
    )
    parser.add_argument("--port", type=int, default=18424, help="Local DBX Web port")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    options(parser)
    args = parser.parse_args()
    prepare(args.package, args.sha256, args.port)
