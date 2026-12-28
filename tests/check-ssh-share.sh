#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
cp="${AVA_TEST_CLASSES:-$PWD/android/app/build/tmp/kotlin-classes/debug}"
for spec in 'com.squareup.okhttp3/okhttp/4.9.2:okhttp-4.9.2.jar' 'com.squareup.okio/okio/2.9.0:okio-jvm-2.9.0.jar' 'org.jetbrains.kotlin/kotlin-stdlib/2.1.20:kotlin-stdlib-2.1.20.jar'; do
 f=$(find "$g/${spec%:*}" -name "${spec#*:}" | head -1);test -n "$f";cp="$cp:$f"
done
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cat > "$d/Check.java" <<'JAVA'
import com.avatun.mobile.MmdSubscription;
import java.nio.file.*;
import java.util.Base64;
public class Check {
 static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
 public static void main(String[] args)throws Exception{
  var m=MmdSubscription.INSTANCE;
  var c=m.shareSsh("ssh://fixture:synthetic%2Btest@vpn.example.test:2222#SSH");
  need(c!=null,"standard URI");
  need(c.getPort()==2222 && c.getUser().equals("fixture") && c.getPass().equals("synthetic+test"),"literal fields");
  var p=m.local(c,false);
  need(p.getKind().equals("SSH")&&p.getArgs().size()==4,"existing SSH engine arguments");
  for(String raw:new String[]{"ssh://fixture@vpn.example.test:22","ssh://fixture:dummy@127.0.0.1:22","ssh://fixture:dummy@vpn.example.test:0","ssh://fixture:dummy@vpn.example.test:22?insecure=1","ssh://fixture:dummy@vpn.example.test:22/path","ssh://fixture:%00@vpn.example.test:22"})need(m.shareSsh(raw)==null,"reject incomplete/unsafe URI");
  if(args.length==1){
   String contents=Files.readString(Path.of(args[0])).trim();
   if(!contents.contains("://"))contents=new String(Base64.getDecoder().decode(contents));
   int n=0;for(String line:contents.split("\\R"))if(line.startsWith("ssh://")){need(m.shareSsh(line)!=null,"actual SSH profile");n++;}
   need(n>0,"SSH profile present");System.out.println("Actual Rebecca SSH profile parsed: "+n);
  }
  System.out.println("SSH share URI and guarded native args passed.");
 }
}
JAVA
javac -cp "$cp" "$d/Check.java"
java -cp "$d:$cp" Check "$@"
