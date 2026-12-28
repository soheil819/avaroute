#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
k=$(find "$g/org.jetbrains.kotlin/kotlin-stdlib/2.1.20" -name '*.jar' | head -1)
classes=${AVA_TEST_CLASSES:-$PWD/android/app/build/tmp/kotlin-classes/debug}
d=$(mktemp -d); trap 'rm -rf "$d"' EXIT
cat > "$d/WorkerCheck.java" <<'JAVA'
import com.avatun.mobile.AvaCoreWorker;
import java.util.*;
import java.util.concurrent.*;
public class WorkerCheck {
 static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
 public static void main(String[] args)throws Exception {
  for(int n=0;n<100;n++){
   var q=new AvaCoreWorker();var events=Collections.synchronizedList(new ArrayList<String>());
   var held=new CountDownLatch(1);var done=new CountDownLatch(1);
   need(!q.submit(()->{}),"before bind rejects");q.bind();
   need(q.submit(()->{try{held.await();}catch(InterruptedException e){throw new AssertionError(e);}events.add("first");}),"first submitted");
   q.unbind(()->events.add("unbind"));need(!q.submit(()->events.add("late")),"late unbound message rejects");
   q.bind();need(q.submit(()->events.add("second")),"rebind submitted");
   q.destroy(()->{events.add("destroy");done.countDown();});
   q.bind();need(!q.submit(()->events.add("late")),"destroyed rejects even after attempted bind");
   q.destroy(()->events.add("duplicate"));q.unbind(()->events.add("duplicate"));held.countDown();
   need(done.await(3,TimeUnit.SECONDS),"cleanup completed");
   need(events.equals(List.of("first","unbind","second","destroy")),"lifecycle order");
  }
  System.out.println("100 worker lifecycle regression cycles passed.");
 }
}
JAVA
javac -cp "$classes:$k" "$d/WorkerCheck.java"
java -cp "$d:$classes:$k" WorkerCheck
