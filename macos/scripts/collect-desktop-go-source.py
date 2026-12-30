#!/usr/bin/env python3
"""Collect exact module archives and legal notices from packaged Go executables.
No network access; require matching pinned source archives and fail if missing.
"""
import sys,pathlib,subprocess,shutil,tempfile,zipfile,json,re,hashlib
app,out,notices,go,repo=map(pathlib.Path,sys.argv[1:])
cache=pathlib.Path(subprocess.check_output([str(go),"env","GOMODCACHE"],text=True).strip())/"cache/download"
proxy=out/"go-proxy"
proxy.mkdir(parents=True,exist_ok=True)
notices.mkdir(parents=True,exist_ok=True)
def escape(s):return "".join("!"+c.lower() if c.isupper() else c for c in s)
modules=set(); graphs=set(); versions=set(); records={}
with tempfile.TemporaryDirectory() as scratch:
 for b in sorted((app/"Contents/MacOS").iterdir()):
  if b.name in {"AvaRoute","slipstream-client","xray","ava-openvpn"}:continue
  for arch in ("arm64","x86_64"):
   thin=pathlib.Path(scratch)/f"{b.name}-{arch}"
   subprocess.run(["xcrun","lipo",str(b),"-thin",arch,"-output",str(thin)],check=True,stdout=subprocess.DEVNULL)
   result=subprocess.run([str(go),"version","-m",str(thin)],capture_output=True,text=True,check=True).stdout
   lines=result.splitlines()
   if not lines or "go1." not in lines[0]:raise RuntimeError(f"Missing Go build info {b.name} {arch}")
   vers=lines[0].rsplit(":",1)[-1].strip();versions.add(vers)
   records[f"{b.name}-{arch}"]="\n".join([f"{b.name}-{arch}: {vers}"]+lines[1:])
   deps=[]
   for line in lines[1:]:
    parts=line.strip().split()
    if len(parts)>=3 and parts[0]=="dep":
      deps.append((parts[1],parts[2]))
    elif parts and parts[0]=="=>" and deps:
      deps.pop()
      if len(parts)>=3 and parts[2].startswith("v"):deps.append((parts[1],parts[2]))
   modules.update((m,v) for m,v in deps if v.startswith("v"))
   thin.unlink()
# Module graph metadata for all actually checked-in desktop and independent Go modules.
for directory in list((repo/"macos/native").glob("*")) + [repo/"native/avasing",repo/"native/avahysteria"]+list((repo/"native/avadns").glob("*")):
 for sumfile in [directory/"go.sum",directory/"upstream/go.sum"]:
  if not sumfile.is_file():continue
  for line in sumfile.read_text().splitlines():
   parts=line.split()
   if len(parts)==3:
    graphs.add((parts[0],parts[1].removesuffix("/go.mod")))
missing=[]
for m,v in sorted(graphs|modules):
 path=pathlib.Path(escape(m))/"@v"
 src=cache/path;dst=proxy/path
 for ext in (".mod",".info",".zip",".ziphash"):
  f=src/(escape(v)+ext)
  if f.exists():
   dst.mkdir(parents=True,exist_ok=True);shutil.copy2(f,dst/f.name)
  elif (m,v) in modules and ext in (".mod",".info",".zip"):
   missing.append(f"{m}@{v}{ext}")
 if (m,v) not in modules:continue
 z=src/(escape(v)+".zip")
 if z.exists():
  n=notices/(m.replace("/","_")+"@"+v);n.mkdir(exist_ok=True)
  with zipfile.ZipFile(z) as a:
   for filename in a.namelist():
    parts=filename.split("/")
    if not parts or not re.match(r"(?i)^(license|licence|copying|notice|patents)([._-].*)?$",parts[-1]):continue
    if a.getinfo(filename).file_size>2*1024*1024:continue
    # Strip module path prefix, flatten safely. Keep every legal notice.
    name=hashlib.sha256(filename.encode()).hexdigest()[:10]+"-"+parts[-1]
    (n/name).write_bytes(a.read(filename))
  if not list(n.iterdir()):
   (n/"SOURCE.txt").write_text(f"Exact module source included: {m}@{v}. See its license declarations and upstream source.\n")
out.joinpath("DESKTOP-GO-BUILD-INFO.txt").write_text("\n\n".join(records.values())+"\n")
out.joinpath("MODULES.json").write_text(json.dumps({"runtime_versions":sorted(versions),"binary_modules":[f"{m}@{v}" for m,v in sorted(modules)],"missing":missing},indent=2)+"\n")
print("Go toolchains",sorted(versions),"linked module versions",len(modules),"graph versions",len(graphs),"missing",len(missing))
for m in missing:print("Missing",m)
if missing:raise SystemExit(1)
