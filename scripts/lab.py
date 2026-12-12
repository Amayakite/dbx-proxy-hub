"""Run a disposable, loopback-only DBX Web + MariaDB + proxy test lab.

Only "up" installs the package and creates connections. It requires a fresh
private runtime, a newly started Compose project and an empty DBX Web profile.
"""

import argparse
import http.cookiejar
import json
import os
import re
import secrets
import socket
import subprocess
import time
import urllib.error
import urllib.request
import uuid

from lab_mcp import check_mcp
from lab_network import NAMES, certificate, generate, target
from prepare import PID, ROOT, RUN, options, prepare


def read_env(name):
    return dict(line.split("=", 1) for line in (RUN / name).read_text().splitlines())


def compose(*args, capture=False, install=False):
    project = (RUN / "lab-project").read_text().strip()
    if not re.fullmatch(r"proxy-hub-lab-[0-9a-f]{12}", project):
        raise RuntimeError("Unknown lab project")
    env = dict(
        os.environ, LAB_INSTALL="1" if install else "0", WEB_PORT=read_env("compose.env")["WEB_PORT"]
    )
    command = [
        "docker",
        "compose",
        "-p",
        project,
        "--env-file",
        str(RUN / "compose.env"),
        "-f",
        str(ROOT / "examples/compose.yaml"),
        "-f",
        str(ROOT / "examples/compose.lab.yaml"),
    ]
    return subprocess.run(
        command + list(args), env=env, check=True, text=True, stdout=subprocess.PIPE if capture else None
    ).stdout


def wait_for(action, label, timeout=45):
    deadline = time.monotonic() + timeout
    while True:
        try:
            return action()
        except (OSError, RuntimeError) as exc:
            if time.monotonic() >= deadline:
                raise RuntimeError(label + " not ready") from exc
            time.sleep(1)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Lab:
    def __init__(self):
        self.env = read_env("login.env")
        self.host = "127.0.0.1:" + str(int(read_env("compose.env")["WEB_PORT"]))
        if compose("port", "companion", "4224", capture=True).strip() != self.host:
            raise RuntimeError("Refusing to connect outside this lab")
        self.base = "http://" + self.host
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            NoRedirect(),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        )
        wait_for(lambda: self.api("auth/login", {"password": self.env["DBX_PASSWORD"]}), "DBX login")

    def api(self, path, data=None, mime="application/json"):
        if data is not None and not isinstance(data, bytes):
            data = json.dumps(data).encode()
        req = urllib.request.Request(
            self.base + "/api/" + path, data=data, headers={"Content-Type": mime}
        )
        try:
            with self.opener.open(req, timeout=55) as result:
                raw = result.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            # Never include RPC parameters, environment variables or database credentials.
            raise RuntimeError(f"{path} returned HTTP {e.code}") from None

    def rpc(self, method, **params):
        if method != "list":
            params["revision"] = self.rpc("list")["state"]["revision"]
        if method in ("node", "import", "feed", "shortcut", "forget"):
            params = {"credentials": params}
        return self.api(
            "plugins/invoke", dict(pluginId=PID, method="hub/" + method, params=params, timeoutMs=50000)
        )

    def install(self):
        if self.api("connection/list"):
            raise RuntimeError("Refusing to use an existing DBX profile")
        boundary = uuid.uuid4().hex
        data = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="hub.dbxp"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n"
        ).encode()
        data += (RUN / "plugin.dbxp").read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        self.api(
            "plugins/install?allow_unsigned=true", data, "multipart/form-data; boundary=" + boundary
        )

    def configure(self):
        state = self.rpc("list")
        if state["mode"] != "companion" or state["state"]["nodes"] or self.api("connection/list"):
            raise RuntimeError("Expected an empty test companion and a new DBX profile")
        fixture = json.loads((RUN / "fixture.json").read_text())
        for node in fixture["nodes"]:
            state = self.rpc("node", node=node)
        nodes = {n["name"]: n["id"] for n in state["state"]["nodes"]}
        profiles, configs = [], []
        for port, name in enumerate(NAMES, 17801):
            chain = [nodes["First"], nodes["SOCKS"]] if name == "CHAIN" else [nodes[name]]
            self.rpc(
                "route",
                route=dict(name=name, port=port, enabled=True, chain=chain, targets=[target(name)]),
            )
            profile = dict(
                id="proxy-" + name,
                type="proxy",
                name=name,
                enabled=True,
                proxy_type="socks5",
                host="127.0.0.1",
                port=port,
                username="",
                password="",
            )
            profiles.append(profile)
            configs.append(
                dict(
                    id="fixture-" + name,
                    name="Fixture " + name,
                    host=target(name).split(":")[0],
                    port=3306,
                    db_type="mysql",
                    username="reader",
                    password=fixture["reader"],
                    save_password=True,
                    database="fixture",
                    ssl=False,
                    transport_layers=[dict(profile, id="layer-" + name, profile_id=profile["id"])],
                )
            )
        # A direct DBX login must fail. The only access to the private database
        # network comes through the explicitly configured test gateway.
        try:
            result = self.api("connection/test", dict(config=dict(configs[0], transport_layers=[])))
        except RuntimeError:
            pass
        else:
            if result == "Connection successful":
                raise RuntimeError("Unexpected direct database access")
        print("Direct fixture connection rejected", flush=True)
        # The gateway accepts this database, but this temporary route does not.
        # DBX must not send the query by any alternate path.
        state = self.rpc(
            "route",
            route=dict(
                name="Limited",
                port=17899,
                enabled=True,
                chain=[nodes["SOCKS"]],
                targets=["db-fixture:3307"],
            ),
        )
        limited = state["state"]["routes"][-1]
        test_profile = dict(profiles[0], id="limited", port=17899)
        try:
            result = self.api(
                "connection/test",
                dict(config=dict(configs[0], id="denied", transport_layers=[test_profile])),
            )
        except RuntimeError:
            pass
        else:
            if result == "Connection successful":
                raise RuntimeError("Route accepted a non-listed database")
        finally:
            self.rpc("deleteRoute", id=limited["id"])
        print("Unlisted database rejected by route", flush=True)
        self.api("tunnel-profiles/save", {"profiles": profiles})
        for config in configs:
            if self.api("connection/test", dict(config=config)) != "Connection successful":
                raise RuntimeError("DBX fixture login failed for " + config["name"])
            print("DBX login OK ·", config["name"], flush=True)
        self.api("connection/save", dict(configs=configs))
        by_name = {r["name"]: r for r in self.rpc("list")["state"]["routes"]}
        for name in NAMES:
            self.rpc(
                "shortcut",
                shortcut=dict(
                    name="Fixture " + name, driver="mysql", routeId=by_name[name]["id"], target=target(name)
                ),
            )
        if len(self.rpc("list")["state"].get("shortcuts", [])) != len(NAMES):
            raise RuntimeError("Fixture shortcuts missing")
        print("All connection shortcuts saved", flush=True)

    def probes(self):
        state = self.rpc("list")
        if state["mode"] != "companion" or len(state["state"]["routes"]) != len(NAMES):
            raise RuntimeError("Unexpected test companion")
        for route in state["state"]["routes"]:
            if route["name"] not in NAMES or route["targets"] != [target(route["name"])]:
                raise RuntimeError("Unexpected route. Refusing to probe.")

            def probe():
                if not self.rpc("test", id=route["id"], target=target(route["name"])).get("mysql"):
                    raise RuntimeError("No greeting")

            wait_for(probe, "MySQL greeting via " + route["name"], timeout=12)
        try:
            self.rpc("test", id=route["id"], target="db-fixture:3307")
        except RuntimeError:
            pass
        else:
            raise RuntimeError("Unexpected target accepted")
        print("All database greetings verified. Non-listed probe rejected.", flush=True)
        self.api("plugins/stop", {"plugin_id": PID})

    def mcp(self):
        if self.api("plugins/active"):
            raise RuntimeError("Close the lab workbench before the headless MCP test")
        expected = {"fixture-" + n for n in NAMES}
        rows = self.api("connection/list")
        if {row["id"] for row in rows} != expected or any(
            row.get("host") != target(row["id"].removeprefix("fixture-")).split(":")[0]
            or row.get("port") != 3306
            for row in rows
        ):
            raise RuntimeError("Expected only disposable fixture connections")
        check_mcp(self.base, self.env, self.opener)
        print("Headless MCP checks passed ·", self.base, flush=True)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    options(commands.add_parser("up"))
    for name in ("check", "restart", "down", "resume"):
        commands.add_parser(name)
    args = parser.parse_args()
    if args.command == "down":
        compose("down", "--volumes")
        return
    if args.command == "up":
        with socket.socket() as s:
            s.bind(("127.0.0.1", args.port))
        prepare(args.package, args.sha256, args.port, lab=True)
        generate()
        (RUN / "lab-project").write_text("proxy-hub-lab-" + secrets.token_hex(6))
        try:
            compose("up", "-d", "--wait", install=True)
            Lab().install()
        except Exception:
            compose("down", "--volumes")
            raise
        else:
            # Recreate only the lab Web container with unsigned installation off.
            compose("up", "-d", "--no-deps", "--force-recreate", "web")
        lab = Lab()
        lab.configure()
    if args.command == "resume":
        if compose("ps", "-aq", capture=True).strip():
            raise RuntimeError("Run check for a running lab, or down before resume")
        certificate()
        compose("up", "-d", "--wait")
    if args.command == "restart":
        compose("stop", "web", "companion")
        compose("up", "-d", "--wait")
        # Deliberately avoid starting the plugin before MCP.
        Lab().mcp()
        return
    lab = Lab()
    lab.probes()
    lab.mcp()


if __name__ == "__main__":
    main()
