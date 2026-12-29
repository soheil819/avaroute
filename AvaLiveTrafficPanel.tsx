import React,{useEffect,useRef,useState} from 'react';
import {Alert,AppState,NativeModules,Pressable,StyleSheet,View} from 'react-native';
import {Text} from './AvaText';
import {ui,isRtlLanguage,formatLocale,type AppLanguage} from './AppLanguage';
import {getLayoutTokens,type LayoutTheme,type ColorScheme} from './AvaTheme';
import {byteValue,trafficPercent,formatTrafficPercent} from './DebugTraffic';

export type LiveSnapshot={status:string;phoneAt:number;serverAt:number;duration:number;up:number;down:number;matchedPhone:number;matchedServer:number;intervals:number;gaps:number;localGaps:number};
const native=NativeModules.AvaTrafficHistory as undefined|{liveReport?:(engine:string)=>Promise<unknown>;resetComparison?:()=>Promise<boolean>};
const states=new Set(['checking','no-account','waiting','matched','missing','closed']);
const fields=['phoneAt','serverAt','duration','up','down','matchedPhone','matchedServer','intervals','gaps','localGaps'] as const;
export function validLiveSnapshot(value:unknown):LiveSnapshot|null{
  if(!value||typeof value!=='object')return null;
  const v=value as Record<string,unknown>;
  return typeof v.status==='string'&&states.has(v.status)&&fields.every(k=>byteValue(v[k]))&&byteValue(Number(v.up)+Number(v.down))?v as LiveSnapshot:null;
}
export function liveFreshness(snapshot:LiveSnapshot|null,connected:boolean,now:number){
  const phone=!!snapshot&&connected&&snapshot.status!=='closed'&&now-snapshot.phoneAt>=0&&now-snapshot.phoneAt<=15_000;
  const server=phone&&!!snapshot&&snapshot.serverAt>0&&now-snapshot.serverAt>=0&&now-snapshot.serverAt<=150_000&&snapshot.status==='matched';
  return {phone,server};
}
export function sameLiveSnapshot(a:LiveSnapshot|null|undefined,b:LiveSnapshot|null):boolean{
  if(a===b)return true;
  if(!a||!b)return false;
  return a.status===b.status&&fields.every(k=>a[k]===b[k]);
}
export default function AvaLiveTrafficPanel({engine,connected,supported,language,layoutTheme,colorScheme,active=true}:{
  engine:string|null;connected:boolean;supported:boolean;language:AppLanguage;layoutTheme:LayoutTheme;colorScheme?:ColorScheme;active?:boolean;
}){
  const [snapshot,setSnapshot]=useState<{engine:string;value:LiveSnapshot}|null>(null);
  const [now,setNow]=useState(Date.now());
  const [failed,setFailed]=useState(false);
  const [resetting,setResetting]=useState(false),[revision,setRevision]=useState(0);
  const resetLock=useRef(false),resetVersion=useRef(0);
  useEffect(()=>{
    let live=true,busy=false;
    if(!engine||!supported||!native?.liveReport){setSnapshot(null);setFailed(false);return;}
    if(!active)return;
    const refresh=async()=>{
      if(!live||AppState.currentState!=='active'||busy||resetLock.current)return;
      const version=resetVersion.current;busy=true;
      try{
        const value=validLiveSnapshot(await native.liveReport!(engine));
        if(live&&version===resetVersion.current&&!resetLock.current){
          setSnapshot(prev=>value?(prev?.engine===engine&&sameLiveSnapshot(prev.value,value)?prev:{engine,value}):null);
          setFailed(false);
        }
      }catch{if(live&&version===resetVersion.current&&!resetLock.current){setSnapshot(null);setFailed(true);}}
      finally{busy=false;if(live)setNow(Date.now());}
    };
    void refresh();
    // Only read local snapshots. Network sampling stays on the existing VPN service's one-minute cadence.
    const timer=connected?setInterval(()=>void refresh(),2000):null;
    const final=connected?null:setTimeout(()=>void refresh(),1500);
    const listener=AppState.addEventListener('change',state=>{if(state==='active')void refresh();});
    return()=>{live=false;if(timer!==null)clearInterval(timer);if(final!==null)clearTimeout(final);listener.remove();};
  },[engine,connected,supported,revision,active]);
  const s=snapshot?.engine===engine?snapshot?.value??null:null;
  const fresh=liveFreshness(s,connected&&supported,now);
  const p=getLayoutTokens(layoutTheme,colorScheme),rtl=isRtlLanguage(language),t=(fa:string,en:string)=>ui(language,fa,en);
  const confirmReset=()=>{
    if(!native?.resetComparison||resetLock.current)return;
    Alert.alert(t('ریست مقایسهٔ حجم','Reset usage comparison'),
      t('همهٔ نمونه‌های مقایسهٔ خودکار گوشی و سرور پاک می‌شوند و پایش از مبنای جدید ادامه پیدا می‌کند. تاریخچهٔ مصرف واقعی گوشی، گزارش‌های دستی و اشتراک باقی می‌مانند.','Delete all automatic phone/server comparison samples and start from a new baseline. Recorded phone traffic, manual reports and subscriptions are preserved.'),[
        {text:t('انصراف','Cancel'),style:'cancel'},
        {text:t('ریست مقایسه','Reset comparison'),style:'destructive',onPress:()=>{
          if(resetLock.current)return;
          resetLock.current=true;resetVersion.current++;setResetting(true);
          void (async()=>{
            try{
              if(!await native.resetComparison!())throw Error();
              setSnapshot(null);setFailed(false);setRevision(v=>v+1);
            }catch{Alert.alert(t('ریست ناموفق بود','Reset failed'),t('دوباره تلاش کن.','Try again.'));}
            finally{resetLock.current=false;setResetting(false);}
          })();
        }}
      ]);
  };
  const textStyle={color:p.ink,textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  const noteStyle={...textStyle,color:p.muted,fontSize:12,lineHeight:19};
  const rowDir={direction:'ltr' as const,flexDirection:rtl?'row-reverse' as const:'row' as const};
  const fmt=(value:number)=>value.toLocaleString(formatLocale(language))+' B ('+(value/1e6).toFixed(3)+' MB)';
  const clock=(at:number)=>at>0?new Date(at).toLocaleTimeString(formatLocale(language)):'—';
  const duration=(ms:number)=>{
    const n=Math.floor(ms/1000),h=Math.floor(n/3600),m=Math.floor(n%3600/60),sec=n%60;
    return [h,m,sec].map(x=>String(x).padStart(2,'0')).join(':');
  };
  const metric=(name:string,value:string)=><View style={styles.metric}><Text style={noteStyle}>{name}</Text><Text selectable style={[textStyle,styles.value]}>{value}</Text></View>;
  let status=connected?t('در انتظار نمونهٔ گوشی','Waiting for phone sample'):t('VPN قطع است','VPN disconnected');
  if(connected&&!supported)status=t('این موتور شمارندهٔ معتبر برای پایش ندارد','This engine has no reliable monitor counter');
  else if(failed)status=t('خواندن پایش ناموفق بود','Could not read monitor');
  else if(fresh.phone)status=t('پایش گوشی زنده است','Phone monitor is live');
  else if(connected&&s)status=t('نمونهٔ گوشی قدیمی است','Phone sample is stale');
  const serverStatus=!s||!fresh.phone?t('نمونهٔ جاری در دسترس نیست','No current server sample'):
    s.status==='no-account'?t('لینک HTTPS حساب در دسترس نیست','No known HTTPS account'):
    s.status==='missing'?t('خواندن سرور ناموفق یا ناقص','Server sample unavailable'):
    s.status==='checking'?t('در حال دریافت نمونهٔ سرور','Reading server sample'):
    s.status==='waiting'?t('در انتظار نمونهٔ دوم معتبر','Waiting for the second valid sample'):
    fresh.server?t('مقایسهٔ زنده فعال است','Live comparison active'):t('نمونهٔ سرور قدیمی است','Server sample is stale');
  return <View style={[styles.card,{backgroundColor:p.panel,borderColor:p.line,borderRadius:p.surfaceRadius}]}>
    <View style={[styles.row,rowDir]}><View style={[styles.dot,{backgroundColor:fresh.phone?p.success:p.muted}]}/><Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('پایش زندهٔ خودکار','Automatic live monitoring')}</Text></View>
    {native?.resetComparison&&<Pressable accessibilityRole="button" accessibilityState={{disabled:resetting}} disabled={resetting}
      testID="ava-comparison-reset" onPress={confirmReset} style={({pressed})=>[styles.reset,{borderColor:p.line,backgroundColor:p.panelAlt,borderRadius:p.controlRadius,opacity:resetting ? .5 : pressed ? .78 : 1}]}>
      <Text style={{color:p.ink,textAlign:'center',fontWeight:'600'}}>{resetting?t('در حال ریست…','Resetting…'):t('ریست مقایسهٔ حجم','Reset usage comparison')}</Text>
    </Pressable>}
    <Text style={noteStyle}>{status} · {t('گوشی: هر چند ثانیه؛ سرور: هر دقیقه','Phone: every few seconds; server: every minute')}</Text>
    {s&&<>
      <Text style={noteStyle}>{t('آخرین نمونهٔ گوشی','Last phone sample')}: {clock(s.phoneAt)} · {t('مدت ثبت‌شده','Recorded duration')}: {duration(s.duration)}{!fresh.phone?' · '+t('دادهٔ قبلی','Previous data'):''}</Text>
      <View style={[styles.metricsRow,rowDir]}>
        {metric(t('ارسال گوشی','Phone upload'),fmt(s.up))}
        {metric(t('دریافت گوشی','Phone download'),fmt(s.down))}
      </View>
      {metric(t('کل گوشی از شروع پایش','Phone total since monitoring began'),fmt(s.up+s.down))}
      {!!s.localGaps&&<Text style={noteStyle}>{t('وقفه یا ریست شمارنده؛ مقدار ثبت‌شده کامل نیست.','Counter reset or gap: recorded total may be incomplete.')}</Text>}
    </>}
    <View style={[styles.rule,{backgroundColor:p.line}]}/>
    <Text style={[textStyle,{fontWeight:'600'}]}>{serverStatus}</Text>
    {s&&<>
      <Text style={noteStyle}>{t('آخرین نمونهٔ معتبر سرور','Last valid server sample')}: {clock(s.serverAt)}</Text>
      {s.intervals>0?<>
        {!fresh.server&&<Text style={noteStyle}>{t('فقط آخرین بازه‌های معتبر، نه اختلاف لحظه‌ای.','Last valid matched intervals only, not a current difference.')}</Text>}
        <View style={[styles.metricsRow,rowDir]}>
          {metric(t('گوشی در بازه‌های مشترک','Phone in matched intervals'),fmt(s.matchedPhone))}
          {metric(t('سرور در بازه‌های مشترک','Server in matched intervals'),fmt(s.matchedServer))}
        </View>
        {metric(t('اختلاف سرور − گوشی','Server − phone difference'),fmt(s.matchedServer-s.matchedPhone))}
        {metric(t('درصد اختلاف نسبت به گوشی','Percentage difference relative to phone'),formatTrafficPercent(trafficPercent(s.matchedPhone,s.matchedServer)))}
        <Text style={noteStyle}>{t('اگر مصرف گوشی در بازه‌های مشترک صفر باشد، درصد اختلاف تعریف نمی‌شود.','If matched phone usage is zero, percentage difference is undefined.')}</Text>
        <Text style={noteStyle}>{s.intervals} {t('بازهٔ معتبر','matched intervals')} · {s.gaps} {t('وقفه','gaps')}</Text>
      </>:<Text style={noteStyle}>{t('اختلاف هنوز نامشخص است؛ صفر فرض نمی‌شود.','Difference is unknown, not assumed zero.')}</Text>}
    </>}
  </View>;
}
const styles=StyleSheet.create({card:{borderWidth:1,padding:14,gap:10},row:{flexDirection:'row',alignItems:'center',gap:8},dot:{width:9,height:9,borderRadius:5},heading:{fontSize:17,fontWeight:'600',flexShrink:1},metric:{flex:1,minWidth:0,gap:3},metricsRow:{flexDirection:'row',flexWrap:'wrap',gap:12},value:{fontWeight:'600',fontSize:14,writingDirection:'ltr'},rule:{height:1},reset:{borderWidth:1,padding:12,minHeight:44,justifyContent:'center'}});
