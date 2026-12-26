"""Generate disposable localhost TLS identities and exercise the real proxy end to end."""
import json, os, re, socket, ssl, subprocess, sys, tempfile, threading, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

binary, parse = map(lambda x: str(Path(x).resolve()),sys.argv[1:3])
arch = sys.argv[3]
core=["arch","-"+arch,binary]
expected=b"ava-loopback-proxy-ok"
class Route(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(expected)
    def log_message(self,*a): pass
def free():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]
def run(*a, **k):
    return subprocess.run(a,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,**k).stdout
def wait(port,p):
    for _ in range(70):
        if p.poll() is not None:
            raise RuntimeError(p.stderr.read().decode(errors='replace')[:800])
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=.10): return
        except OSError: time.sleep(.06)
    raise RuntimeError("loopback port did not become ready")
def stop(p):
    p.terminate()
    try: p.wait(timeout=3)
    except subprocess.TimeoutExpired: p.kill();p.wait()
with tempfile.TemporaryDirectory(prefix="ava-mac-loopback-") as tmp:
    os.chmod(tmp,0o700)
    d=Path(tmp)
    ca,key=d/'ca.pem',d/'ca-key.pem'
    cert,skey=d/'server.pem',d/'server-key.pem'
    ext=d/'server-ext.cnf'
    ext.write_text('subjectAltName=DNS:ava-fixture.invalid,IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n')
    run('/usr/bin/openssl','req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
        '-subj','/CN=Ava local fixture CA','-keyout',str(key),'-out',str(ca))
    run('/usr/bin/openssl','req','-new','-newkey','rsa:2048','-sha256','-nodes','-subj','/CN=ava-fixture.invalid',
        '-keyout',str(skey),'-out',str(d/'server.csr'))
    run('/usr/bin/openssl','x509','-req','-in',str(d/'server.csr'),'-CA',str(ca),'-CAkey',str(key),
        '-CAcreateserial','-out',str(cert),'-days','1','-sha256','-extfile',str(ext))
    realityKey=run(*core,'x25519').decode()
    public=re.search(r'(?:Password(?: \(PublicKey\))?|Public key):\s*([A-Za-z0-9_-]+)',realityKey,re.I).group(1)
    remote=free(); listener=free(); trojan=free(); proxy_web=free(); stats_port=free()
    print(run(parse,tmp,str(remote),str(listener),public,str(trojan),str(proxy_web),str(stats_port)).decode().strip())
    for name in ('client','reality','websocket','trojan'):
        run(*core,'run','-test','-config','stdin:',input=(d/(name+'.json')).read_bytes())
    print('Xray validated all three transport configurations.')
    server={"log":{"loglevel":"none"},"inbounds":[{"listen":"127.0.0.1","port":remote,"protocol":"vless",
        "settings":{"clients":[{"id":"11111111-2222-4333-8444-555555555555"}],"decryption":"none"},
        "streamSettings":{"network":"raw","security":"tls","tlsSettings":{"certificates":[
        {"certificateFile":str(cert),"keyFile":str(skey)}]}}}],"outbounds":[{"protocol":"freedom"}]}
    server["inbounds"].append({"listen":"127.0.0.1","port":trojan,"protocol":"trojan",
                              "settings":{"clients":[{"password":"synthetic-test-secret"}]},
                              "streamSettings":server["inbounds"][0]["streamSettings"]})
    with ThreadingHTTPServer(('127.0.0.1',0),Route) as http, ThreadingHTTPServer(('127.0.0.1',0),Route) as https:
        tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert,skey)
        https.socket=tls.wrap_socket(https.socket,server_side=True)
        https.daemon_threads=True
        threading.Thread(target=https.serve_forever,daemon=True).start()
        server["outbounds"][0]["settings"]={"finalRules":[
            {"action":"allow","network":"tcp","ip":["127.0.0.1/32"],"port":f"{http.server_port},{https.server_port}"},
            {"action":"block","blockDelay":"0"}
        ]}
        srv=subprocess.Popen([*core,'run','-config','stdin:'],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        srv.stdin.write(json.dumps(server).encode());srv.stdin.close()
        http.daemon_threads=True
        threading.Thread(target=http.serve_forever,daemon=True).start()
        try:
            wait(remote,srv); wait(trojan,srv)
            for name,trusted in (("client",False),("client",True),("trojan",True)):
                cfg=json.loads((d/(name+".json")).read_bytes())
                # Trust only the synthetic CA for this hermetic test. No production config or OS setting is changed.
                if trusted:
                    cfg['outbounds'][0]['streamSettings']['tlsSettings']['certificates']=[{"usage":"verify","certificateFile":str(ca)}]
                c=subprocess.Popen([*core,'run','-config','stdin:'],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
                c.stdin.write(json.dumps(cfg).encode()); c.stdin.close()
                try:
                    wait(listener,c)
                    wait(proxy_web,c)
                    for proxy,url in [
                        (f'socks5h://127.0.0.1:{listener}',f'http://127.0.0.1:{http.server_port}/'),
                        (f'http://127.0.0.1:{proxy_web}',f'http://127.0.0.1:{http.server_port}/'),
                        (f'http://127.0.0.1:{proxy_web}',f'https://127.0.0.1:{https.server_port}/'),
                    ]:
                        r=subprocess.run(['/usr/bin/curl','-fsS','--max-time','5','--noproxy','','--proxy',
                            proxy,'--cacert',str(ca),url],capture_output=True)
                        if trusted: assert r.returncode==0 and r.stdout==expected,r.stderr.decode()
                        else: assert r.returncode!=0 and r.stdout!=expected
                    if trusted:
                        data=run(*core,'api','statsquery',f'--server=127.0.0.1:{stats_port}','-pattern','inbound>>>','-timeout','1')
                        stats={x['name']:int(x.get('value',0)) for x in json.loads(data)['stat']}
                        for tag in ('local','web'):
                            for direction in ('uplink','downlink'):
                                assert stats[f'inbound>>>{tag}>>>traffic>>>{direction}']>0, stats
                finally: stop(c)
            print(f'{arch}: inbound stats verified; untrusted TLS rejected; trusted loopback HTTP delivered through SOCKS5, HTTP and HTTPS CONNECT over VLESS/TLS and Trojan/TLS.')
        finally:
            stop(srv); http.shutdown(); https.shutdown()
