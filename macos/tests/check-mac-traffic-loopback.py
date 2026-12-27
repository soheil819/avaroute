#!/usr/bin/env python3
"""Exercise only loopback HTTP through the supplied macOS Xray binary.
Usage: python3 check-mac-traffic-loopback.py XRAY_BINARY COUNTER_TEST_BINARY
No saved profiles, external servers or system proxy changes.
"""
import http.server
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time

xray, fixture = map(str, sys.argv[1:3])

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

socks, web, stats = [free_port() for _ in range(3)]
assert len({socks, web, stats}) == 3

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"x" * 16_384)
    def log_message(self, *_):
        pass

server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
process = subprocess.Popen([xray, "run", "-config", "stdin:"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
def sample():
    return subprocess.run([xray, "api", "statsquery", "--server=127.0.0.1:"+str(stats), "-pattern", "inbound>>>", "-timeout", "1"], capture_output=True, timeout=4)

try:
    doc = {"log":{"loglevel":"none"},"inbounds":[{"port":socks,"listen":"127.0.0.1","tag":"local","protocol":"socks","settings":{"auth":"noauth","udp":True}},{"port":web,"listen":"127.0.0.1","tag":"web","protocol":"http"}],"outbounds":[{"protocol":"freedom","tag":"proxy"}],"api":{"tag":"monitor","listen":"127.0.0.1:"+str(stats),"services":["StatsService"]},"stats":{},"policy":{"system":{"statsInboundUplink":True,"statsInboundDownlink":True}}}
    process.stdin.write(json.dumps(doc).encode())
    process.stdin.close()
    for _ in range(20):
        result = sample()
        if result.returncode == 0:
            break
        time.sleep(0.1)
    assert result.returncode == 0, "Xray local stats API unavailable"
    before = result.stdout
    response = subprocess.run(["curl","-fsS","--noproxy","","-x","http://127.0.0.1:"+str(web),"http://127.0.0.1:"+str(server.server_port)+"/"], capture_output=True, check=True, timeout=5)
    assert len(response.stdout) == 16_384
    result = sample()
    assert result.returncode == 0
    with tempfile.TemporaryDirectory() as td:
        paths = [Path(td) / name for name in ("before.json","after.json")]
        paths[0].write_bytes(before)
        paths[1].write_bytes(result.stdout)
        subprocess.run([fixture, *map(str, paths)], check=True)
finally:
    process.terminate()
    process.wait(timeout=5)
    server.shutdown()
    server.server_close()
