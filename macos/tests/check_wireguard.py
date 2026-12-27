"""Hermetic IPv4 TCP/WireGuard test on loopback; no networking settings change."""
import ipaddress,json,os,re,socket,struct,subprocess,sys,tempfile,threading,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
xray=str(Path(sys.argv[1]).resolve()); check=str(Path(sys.argv[2]).resolve())
base=['arch','-'+sys.argv[3],xray]
expected=b'wireguard-proxy-ok'
def free(proto=socket.SOCK_STREAM):
    with socket.socket(socket.AF_INET,proto) as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]
def keys():
    v=subprocess.check_output([*base,'wg']).decode()
    return tuple(re.search(regex,v)[1] for regex in (r'PrivateKey:\s*(\S+)',r'(?:Password \(PublicKey\)|PublicKey|Public key):\s*(\S+)'))
def spawn(config):
    child=subprocess.Popen([*base,'run','-config','stdin:'],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    child.stdin.write(config);child.stdin.close()
    return child
def wait(port,p):
    for _ in range(60):
        if p.poll() is not None: raise RuntimeError(p.stderr.read().decode())
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=.10): return
        except OSError:time.sleep(.07)
    raise RuntimeError('No local listener')
def end(p):
    p.terminate()
    try: p.wait(timeout=2)
    except subprocess.TimeoutExpired:p.kill();p.wait()
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200);self.end_headers();self.wfile.write(expected)
    def log_message(self,*a):pass

with tempfile.TemporaryDirectory(prefix='ava-wg-loopback-') as tmp, ThreadingHTTPServer(('127.0.0.1',0),Handler) as http:
    path=Path(tmp)
    http.daemon_threads=True
    thread=threading.Thread(target=http.serve_forever,daemon=True);thread.start()
    server_key,server_pub=keys(); client_key,client_pub=keys();wrong_key,_=keys()
    wg_port=free(socket.SOCK_DGRAM); socks_port=free(); web_port=free()
    # DNS responder is on host loopback only; through tunnel, query goes to 10.40.1.1.
    dns=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);dns.bind(('127.0.0.1',0))
    dns_count=[]
    def answer_dns():
        while True:
            try: data,peer=dns.recvfrom(1024)
            except OSError:return
            end_name=12
            while end_name<len(data) and data[end_name]:end_name+=1+data[end_name]
            end_name+=1
            qtype=data[end_name:end_name+2]
            question=data[12:end_name+4]
            is_a=qtype==b'\x00\x01'
            response=data[:2]+struct.pack('!HHHHH',0x8180,1,int(is_a),0,0)+question
            if is_a:
                response+=b'\xc0\x0c'+struct.pack('!HHIH',1,1,1,4)+ipaddress.ip_address('10.40.1.1').packed
            dns_count.append(is_a)
            dns.sendto(response,peer)
    threading.Thread(target=answer_dns,daemon=True).start()
    srv={"log":{"loglevel":"none"},"inbounds":[{"listen":"127.0.0.1","port":wg_port,"protocol":"wireguard",
         "settings":{"secretKey":server_key,"peers":[{"publicKey":client_pub,"allowedIPs":["10.40.1.2/32"]}]}}],
         "routing":{"rules":[{"network":"udp","port":"53","outboundTag":"dns"}]},
         "outbounds":[{"protocol":"freedom","settings":{"redirect":f"127.0.0.1:{http.server_port}",
         "finalRules":[{"action":"allow","network":"tcp","ip":["127.0.0.1/32"],"port":http.server_port},
                       {"action":"block","blockDelay":"0"}]}},
         {"tag":"dns","protocol":"freedom","settings":{"redirect":f"127.0.0.1:{dns.getsockname()[1]}",
         "finalRules":[{"action":"allow","network":"udp","ip":["127.0.0.1/32"],"port":dns.getsockname()[1]},
                       {"action":"block","blockDelay":"0"}]}}]}
    server=spawn(json.dumps(srv).encode())
    conf=path/'test.conf'; outgoing=path/'out.json'
    try:
        for correct,k in [(True,client_key),(False,wrong_key)]:
            conf.write_text(f'[Interface]\nPrivateKey = {k}\nAddress = 10.40.1.2/32\nDNS = 10.40.1.1\nMTU = 1280\n\n[Peer]\nPublicKey = {server_pub}\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:{wg_port}\n')
            subprocess.run([check,str(conf),str(outgoing),str(socks_port),str(web_port)],check=True)
            client=spawn(outgoing.read_bytes())
            try:
                wait(socks_port,client);wait(web_port,client)
                tests=[(f'socks5h://127.0.0.1:{socks_port}','http://10.40.1.1:8082/')]
                if correct:
                    tests.append((f'http://127.0.0.1:{web_port}','http://wg-fixture.invalid:8082/'))
                for proxy,target in tests:
                    r=subprocess.run(['/usr/bin/curl','-fsS','--noproxy','','--max-time','5','--proxy',proxy,target],capture_output=True)
                    if correct:assert r.returncode==0 and r.stdout==expected,r.stderr.decode()
                    else:assert r.returncode!=0 and r.stdout!=expected,'unauthenticated peer unexpectedly worked'
                if correct:assert any(dns_count),'DNS did not travel inside WireGuard'
            finally:end(client)
    finally:end(server);dns.close();http.shutdown()
print(sys.argv[3]+': real WireGuard TCP over SOCKS + HTTP, tunnel DNS, and wrong-key rejection verified.')
