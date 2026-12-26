"""Loopback-only data-plane verification for newly projected Xray protocols.
Usage: python3 check_xray_parity.py XRAY SWIFT_FIXTURE_RUNNER
"""
import base64, json, socket, subprocess, sys, tempfile, threading, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

binary, runner = map(lambda x: str(Path(x).resolve()),sys.argv[1:3])
def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]
def stop(p):
    p.terminate()
    try: p.wait(timeout=3)
    except subprocess.TimeoutExpired: p.kill(); p.wait()
def start(config):
    process=subprocess.Popen([binary,'run','-config','stdin:'],stdin=subprocess.PIPE,
                             stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    process.stdin.write(config);process.stdin.close()
    return process
def wait(p, nr):
    for _ in range(100):
        if p.poll() is not None: raise RuntimeError(p.stderr.read().decode(errors='replace')[:800])
        try:
            with socket.create_connection(('127.0.0.1',nr),timeout=.1): return
        except OSError: time.sleep(.025)
    raise RuntimeError('No listener on loopback')
data=b'ava-parity-fixture-data'
class LocalSite(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200);self.end_headers();self.wfile.write(data)
    def log_message(self,*a): pass
with ThreadingHTTPServer(('127.0.0.1',0),LocalSite) as site:
    threading.Thread(target=site.serve_forever,daemon=True).start()
    try:
        # Fixed test credentials only. No user configurations, remote servers or system proxy changes.
        ident='11111111-2222-4333-8444-555555555555'
        for protocol in ('vmess','shadowsocks','socks'):
            remote,listen,http,stats=port(),port(),port(),port()
            if protocol=='vmess':
                settings={'clients':[{'id':ident,'alterId':0}]}
                value={'v':'2','ps':'fixture','add':'127.0.0.1','port':str(remote),'id':ident,'aid':'0','net':'tcp','type':'none','scy':'auto'}
                link='vmess://'+base64.b64encode(json.dumps(value).encode()).decode()
            elif protocol=='shadowsocks':
                settings={'method':'aes-128-gcm','password':'fixture-synthetic','network':'tcp'}
                link='ss://'+base64.b64encode(b'aes-128-gcm:fixture-synthetic').decode()+'@127.0.0.1:'+str(remote)
            else:
                settings={'auth':'password','accounts':[{'user':'fixture','pass':'synthetic'}]}
                link=f'socks5://fixture:synthetic@127.0.0.1:{remote}'
            server_cfg={'log':{'loglevel':'none'},'inbounds':[{'listen':'127.0.0.1','port':remote,'protocol':protocol,'settings':settings}],
                        'outbounds':[{'protocol':'freedom','settings':{'finalRules':[
                            {'action':'allow','network':'tcp','ip':['127.0.0.1/32'],'port':str(site.server_port)},
                            {'action':'block','blockDelay':'0'}]}}]}
            server=start(json.dumps(server_cfg).encode())
            client=None
            try:
                wait(server,remote)
                cfg=subprocess.check_output([runner,link,str(listen),str(http),str(stats)])
                client=start(cfg)
                wait(client,listen); wait(client,http)
                for proxy in (f'socks5h://127.0.0.1:{listen}',f'http://127.0.0.1:{http}'):
                    response=subprocess.run(['/usr/bin/curl','-fsS','--max-time','5','--noproxy','','--proxy',proxy,
                                            f'http://127.0.0.1:{site.server_port}/'],capture_output=True)
                    assert response.returncode==0 and response.stdout==data,(protocol,response.stderr.decode())
                raw=subprocess.check_output([binary,'api','statsquery',f'--server=127.0.0.1:{stats}','-pattern','inbound>>>','-timeout','1'])
                measured={x['name']:int(x.get('value',0)) for x in json.loads(raw)['stat']}
                assert all(measured[f'inbound>>>{tag}>>>traffic>>>{direction}']>0 for tag in ('local','web') for direction in ('uplink','downlink'))
                print(protocol+': SOCKS + HTTP payload and four inbound counters verified via real bundled engine')
            finally:
                if client is not None:stop(client)
                stop(server)
    finally:
        site.shutdown()
