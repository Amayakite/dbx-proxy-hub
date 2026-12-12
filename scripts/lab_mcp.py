"""HTTP and stdio smoke tests for freshly generated fixture connections only."""

import json
import os
import select
import subprocess
import urllib.request

from lab_network import NAMES
from prepare import RUN

PROTOCOL = "2025-06-18"


def call_suite(send, mode):
    def call(idx, method, **params):
        message = dict(jsonrpc="2.0", method=method, params=params)
        if idx:
            message["id"] = idx
        response = send(message)
        if idx:
            if not response or "error" in response or response.get("id") != idx:
                raise RuntimeError(f"{mode} {method} failed")
            return response["result"]

    info = call(
        1,
        "initialize",
        protocolVersion=PROTOCOL,
        capabilities={},
        clientInfo=dict(name="proxy-hub-lab", version="1.0"),
    )["serverInfo"]
    call(None, "notifications/initialized")
    names = [t["name"] for t in call(2, "tools/list")["tools"]]
    if "dbx_query" not in names:
        raise RuntimeError("dbx_query unavailable")
    print(f"{mode} {info['name']} {info['version']} · {len(names)} MCP tools", flush=True)
    for i, name in enumerate(NAMES):
        # A computed value prevents an echoed SQL statement from passing this test.
        result = call(
            i + 3,
            "tools/call",
            name="dbx_query",
            arguments={
                "connection_id": "fixture-" + name,
                "database": "fixture",
                "sql": "SELECT 726400 + 13 AS route_probe",
            },
        )
        if result.get("isError") or "726413" not in json.dumps(result.get("content")):
            raise RuntimeError(f"{mode} fixture-{name} returned no computed result")
        print(f"  {mode} · {name} · 726413", flush=True)


def check_mcp(base, env, opener):
    def http(payload):
        request = urllib.request.Request(
            base + "/mcp",
            data=json.dumps(payload).encode(),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
                "Authorization": "Bearer " + env["DBX_WEB_MCP_TOKEN"],
                "MCP-Protocol-Version": PROTOCOL,
            },
        )
        with opener.open(request, timeout=30) as response:
            if response.status == 202:
                return
            for line in response:
                text = line.decode().strip().removeprefix("data: ").strip()
                if text.startswith("{"):
                    obj = json.loads(text)
                    if obj.get("id") == payload.get("id"):
                        return obj

    call_suite(http, "HTTP")
    # This process gets only the throwaway Web login. No inherited DBX project
    # directory, user configuration, local MCP settings or proxy environment.
    home = RUN / "mcp-home"
    home.mkdir(mode=0o700, exist_ok=True)
    client = subprocess.Popen(
        [str(RUN / "dbx-mcp")],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        cwd=home,
        bufsize=0,
        env=dict(
            HOME=str(home),
            PATH=os.defpath,
            DBX_WEB_URL=base,
            DBX_WEB_PASSWORD=env["DBX_PASSWORD"],
            DBX_READ_ONLY="true",
        ),
    )

    def stdio(payload):
        client.stdin.write((json.dumps(payload) + "\n").encode())
        if "id" not in payload:
            return
        while True:
            if not select.select([client.stdout], [], [], 30)[0]:
                raise RuntimeError("stdio timeout")
            line = client.stdout.readline()
            if not line:
                raise RuntimeError("stdio closed")
            result = json.loads(line)
            if result.get("id") == payload["id"]:
                return result

    try:
        call_suite(stdio, "stdio")
    finally:
        client.terminate()
        try:
            client.wait(timeout=5)
        except subprocess.TimeoutExpired:
            client.kill()
            client.wait()
    for name in NAMES:
        query = [
            str(RUN / "dbx-cli"),
            "query",
            "Fixture " + name,
            "SELECT 726400 + 13 AS route_probe",
            "--json",
        ]
        result = subprocess.run(
            query,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=home,
            timeout=30,
            env=dict(
                HOME=str(home),
                PATH=os.defpath,
                DBX_WEB_URL=base,
                DBX_WEB_PASSWORD=env["DBX_PASSWORD"],
                DBX_READ_ONLY="true",
            ),
        )
        if result.returncode or b"726413" not in result.stdout:
            raise RuntimeError(f"CLI fixture-{name} returned no computed result")
    print(f"CLI · {len(NAMES)} database queries passed", flush=True)
