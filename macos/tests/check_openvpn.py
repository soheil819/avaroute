"""End-to-end OpenVPN TCP/UDP without creating a host TUN, routes, or DNS settings."""
import json, os, socket, subprocess as sp, sys, tempfile, time
from pathlib import Path
openvpn, bridge, peer, xray, render = [str(Path(p).resolve()) for p in sys.argv[1:]]
env={"PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"}
openssl="/usr/bin/openssl"
def cmd(*args, **kwargs):
    return sp.run(args,check=True,stdout=sp.PIPE,stderr=sp.PIPE,**kwargs).stdout
def port(tp=socket.SOCK_STREAM):
    with socket.socket(socket.AF_INET,tp) as s:
        s.bind(("127.0.0.1",0));return s.getsockname()[1]
def stop(p):
    if p.poll() is None:
        p.terminate()
        try:p.wait(timeout=4)
        except sp.TimeoutExpired:p.kill();p.wait()
def readiness(p,listen,log):
    for _ in range(150):
        if p.poll() is not None:break
        try:
            with socket.create_connection(("127.0.0.1",listen),timeout=.10): return
        except OSError:time.sleep(.07)
    raise RuntimeError(log.read_text(errors="replace")[-4500:])

with tempfile.TemporaryDirectory(prefix="ava-ovpn-fixture-") as path:
    d=Path(path); os.chmod(d,0o700)
    for ca in ("ca","untrusted"):
        cmd(openssl,"req","-new","-newkey","rsa:2048","-nodes","-x509","-sha256","-days","1",
            "-subj",f"/CN={ca}","-keyout",f"{ca}.key","-out",f"{ca}.crt",cwd=d)
    for node in ("server","client"):
        cmd(openssl,"req","-new","-newkey","rsa:2048","-nodes","-sha256","-subj",f"/CN={node}",
            "-keyout",f"{node}.key","-out",f"{node}.csr",cwd=d)
        ext=d/f"{node}.ext"
        ext.write_text(f"extendedKeyUsage={node}Auth\nkeyUsage=digitalSignature,keyEncipherment\nbasicConstraints=critical,CA:FALSE\n")
        cmd(openssl,"x509","-req","-in",f"{node}.csr","-CA","ca.crt","-CAkey","ca.key","-CAcreateserial",
            "-out",f"{node}.crt","-days","1","-sha256","-extfile",ext,cwd=d)
    verify=d/"fixture-auth"
    verify.write_text("#!/bin/sh\nIFS= read -r user < \"$1\" || exit 1\npass=$(/usr/bin/sed -n '2p' \"$1\")\n[ \"$user\" = local-fixture ] && [ \"$pass\" = local-fixture-pass ]\n")
    verify.chmod(0o700)
    for mode,login in (("udp",False),("tcp",False),("tcp",True),("udp",True)):
        outer=port(socket.SOCK_DGRAM if mode=="udp" else socket.SOCK_STREAM)
        srvlog=d/f"server-{mode}.log"
        result=d/f"profile-{mode}.json"
        xcfg=d/f"xray-{mode}.json"
        conf=d/f"client-{mode}.ovpn"
        sargs=[openvpn,"--server","10.77.0.0","255.255.255.0","--topology","subnet",
               "--dev","tun","--dev-node","unix:"+peer,"--script-security","2","--ifconfig-noexec","--route-noexec",
               "--local","127.0.0.1","--port",str(outer),"--proto","udp4" if mode=="udp" else "tcp4-server",
               "--ca","ca.crt","--cert","server.crt","--key","server.key","--dh","none",
               "--remote-cert-tls","client","--push","dhcp-option DNS 10.77.0.1","--setenv","AVA_OVPN_TEST_PEER","1",
               "--setenv","AVA_OVPN_HTTP",str(port()),"--verb","4"]
        if login:
            sargs+=["--auth-user-pass-verify",str(verify),"via-file","--verify-client-cert","optional"]
        with srvlog.open("w") as log:
            server=sp.Popen(sargs,cwd=d,env=env,stdout=log,stderr=log)
        try:
            for _ in range(100):
                if server.poll() is not None:raise RuntimeError(srvlog.read_text()[-4500:])
                if "Initialization Sequence Completed" in srvlog.read_text():break
                time.sleep(.045)
            else:raise RuntimeError(srvlog.read_text()[-4500:])
            cases=[(True,True)]
            if mode=="tcp":cases.append((False,True))
            if login:cases.append((True,False))
            for valid,password_ok in cases:
                helper,socks,web=port(),port(),port()
                conf.write_text(f"client\ndev tun\nproto {mode}\nremote 127.0.0.1 {outer}\nremote-cert-tls server\n"
                    +"<ca>\n"+(d/("ca.crt" if valid else "untrusted.crt")).read_text()+"</ca>\n"
                    +("auth-user-pass\n" if login else
                      "<cert>\n"+(d/"client.crt").read_text()+"</cert>\n"
                     +"<key>\n"+(d/"client.key").read_text()+"</key>\n"))
                cmd(render,conf,bridge,str(helper),str(socks),str(web),result,xcfg,"local-fixture-pass" if password_ok else "invalid-fixture-pass")
                data=json.loads(result.read_text())
                clientlog=d/f"client-{mode}-{valid}.log"
                with clientlog.open("w") as log:
                    client=sp.Popen([openvpn,*data["args"],"--verb","4"],cwd=d,env=env,stdin=sp.PIPE,stdout=log,stderr=log)
                    client.stdin.write(data["config"].encode());client.stdin.close()
                try:
                    if not valid or not password_ok:
                        for _ in range(110):
                            msg=clientlog.read_text()
                            if (not valid and ("certificate verify failed" in msg.lower() or "VERIFY ERROR" in msg)) or (not password_ok and "AUTH_FAILED" in msg):break
                            time.sleep(.05)
                        else:raise RuntimeError(msg[-4500:])
                        with socket.socket() as test:
                            assert test.connect_ex(("127.0.0.1",helper))!=0,"untrusted CA or bad password unexpectedly opened local bridge"
                        continue
                    readiness(client,helper,clientlog)
                    xlog=d/f"xray-{mode}.log"
                    with xcfg.open("rb") as input_,xlog.open("w") as log:
                        engine=sp.Popen([xray,"run","-config","stdin:"],cwd=d,env=env,stdin=input_,stdout=log,stderr=log)
                    try:
                        readiness(engine,socks,xlog)
                        for proxy,url in [(f"socks5h://127.0.0.1:{socks}","http://10.77.0.1:8081/"),
                                          (f"http://127.0.0.1:{web}","http://ovpn-fixture.invalid:8081/")]:
                            got=sp.run(["/usr/bin/curl","-fsS","--max-time","8","--noproxy","","--proxy",proxy,url],capture_output=True)
                            if got.returncode!=0 or got.stdout!=b"openvpn-userspace-loopback":
                                raise RuntimeError(str(got)+clientlog.read_text()[-3500:]+srvlog.read_text()[-3500:])
                    finally:stop(engine)
                finally:stop(client)
            print(f"OpenVPN over {mode.upper()} ({'password' if login else 'client certificate'}): localhost HTTP and SOCKS on real TLS tunnel; private DNS passed.")
        finally:stop(server)
    print("Wrong CA and wrong password refused before the app bridge became reachable.")
