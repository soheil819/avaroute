"""Isolated test of the Swift SSH profile and macOS OpenSSH, no existing service or credential used."""
import getpass
import os
from pathlib import Path
import socket
import subprocess as sp
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote

check = str(Path(sys.argv[1]).resolve())
expected = b'ssh-dynamic-loopback-ok'
class HTTP(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(expected)
    def log_message(self, *_):
        pass

def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]

def wait(check_port, process, timeout=4):
    until = time.monotonic()+timeout
    while time.monotonic()<until:
        if process.poll() is not None:
            raise RuntimeError(process.stderr.read().decode())
        try:
            with socket.create_connection(('127.0.0.1', check_port), timeout=.2):
                return
        except ConnectionError:
            time.sleep(.045)
    raise RuntimeError('No readiness signal')

def stop(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=3)
    except sp.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)

with tempfile.TemporaryDirectory(prefix='ava-ssh-loop.', dir='/tmp') as tmp:
    d=Path(tmp)
    for name in ('host', 'other-host', 'login'):
        sp.run(['/usr/bin/ssh-keygen','-q','-t','ed25519','-N','','-f',str(d/name)],check=True)
    sp.run([check,(d/'host.pub').read_text()],check=True)
    port, socks = free_port(), free_port()
    agent=sp.Popen(['/usr/bin/ssh-agent','-D','-a',str(d/'agent.sock')],stdout=sp.DEVNULL,stderr=sp.PIPE)
    env={'PATH':'/usr/bin:/bin','SSH_AUTH_SOCK':str(d/'agent.sock')}
    try:
        for i in range(60):
            if (d/'agent.sock').exists(): break
            if agent.poll() is not None: raise RuntimeError(agent.stderr.read().decode())
            time.sleep(.03)
        sp.run(['/usr/bin/ssh-add',str(d/'login')],check=True,env=env,stdout=sp.DEVNULL,stderr=sp.DEVNULL)
        with ThreadingHTTPServer(('127.0.0.1',0),HTTP) as http:
            threading.Thread(target=http.serve_forever,daemon=True).start()
            config=d/'sshd_config'
            config.write_text('\n'.join([
                f'Port {port}','ListenAddress 127.0.0.1',
                f'HostKey {d/"host"}', f'PidFile {d/"sshd.pid"}',
                f'AuthorizedKeysFile {d/"login.pub"}','StrictModes no','UsePAM no',
                'AuthenticationMethods publickey','PasswordAuthentication no',
                'KbdInteractiveAuthentication no','PubkeyAuthentication yes',
                'AllowTcpForwarding local',f'PermitOpen 127.0.0.1:{http.server_port}',
                'PermitTunnel no','PermitTTY no','AllowAgentForwarding no','X11Forwarding no',
                'ForceCommand /usr/bin/false','LogLevel ERROR',
            ])+'\n')
            daemon=sp.Popen(['/usr/sbin/sshd','-D','-e','-f',str(config)],stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.PIPE)
            try:
                wait(port,daemon)
                def link(name):
                    key=' '.join((d/(name+'.pub')).read_text().split()[:2])
                    return f'ssh://{getpass.getuser()}@127.0.0.1:{port}?hostKey={quote(key,safe="")}#Fixture'

                negative=sp.run([check,'launch',str(socks),link('other-host')],env=env,timeout=8,capture_output=True)
                assert negative.returncode!=0 and b'host key' in negative.stderr.lower(), negative.stderr
                prox=sp.Popen([check,'launch',str(socks),link('host')],env=env,stderr=sp.PIPE)
                try:
                    wait(socks,prox,timeout=8)
                    actual=sp.run(['/usr/bin/curl','-fsS','--noproxy','','--max-time','5',
                                   '--proxy',f'socks5h://127.0.0.1:{socks}',
                                   f'http://127.0.0.1:{http.server_port}/'],capture_output=True,check=True)
                    assert actual.stdout==expected,actual.stdout
                    if len(sys.argv)>4:
                        engine,renderer,arch=sys.argv[2:5]
                        public_socks,public_http=free_port(),free_port()
                        profile=sp.check_output([renderer,link('host'),str(public_socks),str(public_http),str(socks)])
                        chain=sp.Popen(['arch','-'+arch,engine,'run','-config','stdin:'],stdin=sp.PIPE,stderr=sp.PIPE)
                        chain.stdin.write(profile);chain.stdin.close()
                        try:
                            wait(public_socks,chain);wait(public_http,chain)
                            for endpoint in [f'socks5h://127.0.0.1:{public_socks}',f'http://127.0.0.1:{public_http}']:
                                result=sp.check_output(['/usr/bin/curl','-fsS','--noproxy','','--max-time','5',
                                           '--proxy',endpoint,f'http://127.0.0.1:{http.server_port}/'])
                                assert result==expected,result
                        finally:stop(chain)
                        print(arch+': Xray SOCKS and HTTP forwarded through pinned OpenSSH.')
                    print('OpenSSH SOCKS tunneled TCP via the loopback SSH server; wrong pinned key was rejected.')
                finally: stop(prox)
            finally: stop(daemon); http.shutdown()
    finally: stop(agent)
