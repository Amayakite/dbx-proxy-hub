"""Generate disposable test gateways. No externally supplied node values."""

import json
import secrets
import subprocess
import uuid

from prepare import RUN

TARGET = "db-fixture:3306"
NAMES = (
    "SOCKS",
    "HY2",
    "CHAIN",
    "HTTP",
    "HTTPS",
    "SS",
    "VMess",
    "VLESS",
    "Trojan",
    "TUIC",
    "AnyTLS",
    "WG",
)


def restricted_gateway(inbounds, host, port):
    return {
        "log": {"disabled": True},
        "inbounds": inbounds,
        "outbounds": [{"type": "direct", "tag": "only"}],
        "route": {
            "rules": [
                {"domain": host, "network": "tcp", "port": port, "action": "route", "outbound": "only"},
                {"action": "reject"},
            ]
        },
    }


def generate_wg():
    def keypair():
        result = subprocess.check_output([str(RUN / "sing-box"), "generate", "wg-keypair"], text=True)
        keys = dict(line.split(": ", 1) for line in result.strip().splitlines() if ": " in line)
        return keys["PrivateKey"], keys["PublicKey"]

    priv, pub = keypair()
    client_key, client_pub = keypair()
    endpoint = dict(
        type="wireguard",
        tag="wg",
        system=False,
        listen_port=51820,
        address=["192.0.2.1/32"],
        private_key=priv,
        peers=[dict(public_key=client_pub, allowed_ips=["192.0.2.2/32"])],
    )
    rule = dict(
        inbound="wg",
        ip_cidr="192.0.2.3/32",
        network="tcp",
        port=3306,
        action="route",
        outbound="only",
        override_address="db-fixture",
    )
    node = dict(
        name="WG",
        kind="wireguard",
        host="gateway",
        port=51820,
        address="192.0.2.2/32",
        extra=pub,
        secret=client_key,
    )
    return endpoint, rule, node


def target(name):
    return "192.0.2.3:3306" if name == "WG" else TARGET


def certificate():
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-nodes",
            "-newkey",
            "rsa:2048",
            "-keyout",
            "lab.key",
            "-out",
            "lab.pem",
            "-days",
            "7",
            "-subj",
            "/CN=gateway",
            "-addext",
            "subjectAltName=DNS:gateway",
        ],
        cwd=RUN,
        check=True,
        stderr=subprocess.DEVNULL,
    )


def generate():
    certificate()
    database_secret = secrets.token_hex(24)
    (RUN / "db.env").write_text(
        f"MARIADB_ROOT_PASSWORD={secrets.token_hex(32)}\nMARIADB_DATABASE=fixture\n"
    )
    sql = RUN / "reader.sql"
    sql.write_text(
        f"CREATE USER 'reader'@'%' IDENTIFIED BY '{database_secret}';\n"
        "GRANT SELECT ON fixture.* TO 'reader'@'%';\n"
    )
    # The entrypoint runs as mysql. The surrounding runtime directory remains 0700.
    sql.chmod(0o644)
    tls = {"enabled": True, "certificate_path": "/lab.pem", "key_path": "/lab.key"}
    nodes, inbounds = [], []

    def add(name, kind, port, server, **kwargs):
        inbounds.append(dict(type=kind, listen="0.0.0.0", listen_port=port, **server))
        nodes.append(dict(name=name, kind=kind, host="gateway", port=port, **kwargs))

    key = secrets.token_hex(24)
    add(
        "SOCKS", "socks", 1080, {"users": [{"username": "lab", "password": key}]}, user="lab", secret=key
    )
    key = secrets.token_hex(24)
    add(
        "HY2",
        "hysteria2",
        8443,
        {"users": [{"password": key}], "tls": tls},
        secret=key,
        sni="gateway",
        alpn="h3",
    )
    for name, port in (("HTTP", 8080), ("HTTPS", 8444)):
        add(name, "http", port, {"tls": tls} if name == "HTTPS" else {}, tls=(name == "HTTPS"))
    key = secrets.token_hex(24)
    cipher = "aes-256-gcm"
    add("SS", "shadowsocks", 8388, {"method": cipher, "password": key}, extra=cipher, secret=key)
    for name, port in (("VMess", 8480), ("VLESS", 8481)):
        identity = str(uuid.uuid4())
        add(
            name,
            name.lower(),
            port,
            {"users": [{"uuid": identity}], "tls": tls},
            secret=identity,
            tls=True,
            sni="gateway",
        )
    for name, port in (("Trojan", 8482), ("AnyTLS", 8483)):
        key = secrets.token_hex(24)
        add(
            name,
            name.lower(),
            port,
            {"users": [{"password": key}], "tls": tls},
            secret=key,
            sni="gateway",
        )
    key, identity = secrets.token_hex(24), str(uuid.uuid4())
    add(
        "TUIC",
        "tuic",
        8484,
        {"users": [{"password": key, "uuid": identity}], "tls": tls},
        user=identity,
        secret=key,
        sni="gateway",
    )
    first = restricted_gateway(
        [{"type": "socks", "listen": "0.0.0.0", "listen_port": 1080}], "gateway", 1080
    )
    nodes.append(dict(name="First", kind="socks", host="first", port=1080))
    (RUN / "first.json").write_text(json.dumps(first))
    endpoint, rule, node = generate_wg()
    nodes.append(node)
    gateway = restricted_gateway(inbounds, "db-fixture", 3306)
    gateway["endpoints"] = [endpoint]
    gateway["route"]["rules"].insert(0, rule)
    (RUN / "gateway.json").write_text(json.dumps(gateway))
    (RUN / "fixture.json").write_text(json.dumps(dict(reader=database_secret, nodes=nodes)))
