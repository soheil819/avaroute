import React,{useEffect,useRef,useState} from 'react';
import {AppState,NativeModules,Pressable,Share,StyleSheet,View} from 'react-native';
import {Text,TextInput} from './AvaText';
import {ui,isRtlLanguage,formatLocale,type AppLanguage} from './AppLanguage';
import {getLayoutTokens,type LayoutTheme,type ColorScheme} from './AvaTheme';
import {isAvaIssuedLink,queryAvaAccount} from './AvaServiceAccount';
import AvaTrafficHistoryPanel from './AvaTrafficHistoryPanel';
import AvaLiveTrafficPanel from './AvaLiveTrafficPanel';
import {nativeCounter,localDelta,comparison,formatTrafficPercent,manualBytes,serverHeaderBytes,freshServerCounter,type Counter,type ServerCounter,type ServerRead,type ServerReadError} from './DebugTraffic';

const bridges:Record<string,string>={xray:'AvaXray',wireguard:'AvaWireGuard',amneziawg:'AvaAmneziaWG',openvpn:'AvaOpenVpn',sstp:'AvaSstp',l2tp:'AvaL2tp',anyconnect:'AvaAnyConnect',mmdssh:'AvaMmdSsh'};
const engineLabels:Record<string,string>={xray:'Xray',wireguard:'WireGuard',amneziawg:'AmneziaWG',openvpn:'OpenVPN',sstp:'SSTP',l2tp:'L2TP/IPsec',anyconnect:'AnyConnect',mmdssh:'SSH (Xray)',ikev2:'IKEv2',ssh:'SSH',dns:'Just DNS'};
const peerEngine=(engine:string)=>engine==='wireguard'||engine==='amneziawg';
type Bridge={trafficSnapshot?:()=>Promise<unknown>;rates?:()=>Promise<unknown>;metrics?:()=>Promise<unknown>;queryOrdinarySubscriptionUsage?:(url:string)=>Promise<string|null>};
export async function readDebugCounter(engine:string):Promise<Counter|null>{
  const b=NativeModules[bridges[engine]] as Bridge|undefined;
  try{
    if(engine==='xray')return nativeCounter(await b?.trafficSnapshot?.());
    if(peerEngine(engine))return nativeCounter(await b?.metrics?.(),true);
    return nativeCounter(await b?.rates?.());
  }catch{return null;}
}
async function readServer(url:string):Promise<ServerRead>{
  if(!url)return {counter:null,error:'no-account'};
  return freshServerCounter(async()=>{
    const b=NativeModules.AvaXray as Bridge|undefined;
    if(isAvaIssuedLink(url))return (await queryAvaAccount(url)).used_bytes;
    if(!b?.queryOrdinarySubscriptionUsage)throw {code:'E_DEBUG_BRIDGE'};
    return serverHeaderBytes(await b.queryOrdinarySubscriptionUsage(url));
  },ms=>new Promise(r=>setTimeout(r,ms)));
}
type Event={at:number;engine:string;kind:'phase'|'notice'|'start'|'stop'|'interrupted'|'server';detail:string};
type Run={engine:string;start:Counter;end:Counter;started:number;ended:number;serverStart:ServerCounter|null;serverEnd:ServerCounter|null;startError:ServerReadError|null;endError:ServerReadError|null;status:'running'|'finished'|'interrupted'};
type Context={engine:string|null;phase:string;subscription:string};
const cap=200;
/** The hook lives in the workspace, not the modal, so closing Settings does not reset a session. */
export function useAvaDebug(engine:string|null,phase:string,subscription:string,notice:string,nativeError:{code:string;at:number}|null) {
  const [events,setEvents]=useState<Event[]>([]);
  const [run,setRun]=useState<Run|null>(null);
  const [busy,setBusy]=useState(false);
  const [serverProblem,setServerProblem]=useState<ServerReadError|null>(null);
  const [problem,setProblem]=useState<'no-counter'|'connection-changed'|null>(null);
  const current=useRef<Context>({engine,phase,subscription});current.current={engine,phase,subscription};
  const source=useRef('');
  const active=useRef<Run|null>(null);
  const locked=useRef(false);
  const stopQueued=useRef(false);
  const missing=useRef(0);
  const mounted=useRef(true);
  const lastPhase=useRef('');
  const append=(kind:Event['kind'],detail:string,which=engine??'')=>{
    if(mounted.current)setEvents(prev=>[...prev,{at:Date.now(),engine:which,kind,detail}].slice(-cap));
  };
  // Only UI-owned diagnostic messages are supplied here; no profile, URLs, credentials or packet contents.
  useEffect(()=>{
    const key=(engine??'')+':'+phase;
    if(lastPhase.current!==key){lastPhase.current=key;append('phase',phase);}
  },[engine,phase]);
  useEffect(()=>{if(notice)append('notice',notice.slice(0,350));},[notice]);
  useEffect(()=>{if(nativeError)append('notice',nativeError.code);},[nativeError]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;active.current=null;source.current='';};},[]);
  const save=(value:Run)=>{active.current=value;if(mounted.current)setRun(value);};
  const interrupted=(value:Run)=>{
    save({...value,status:'interrupted'});
    source.current='';stopQueued.current=false;append('interrupted','counter/session changed or connection lost',value.engine);
  };
  const stillConnected=(which:string)=>current.current.engine===which&&current.current.phase==='connected';
  const start=async(localOnly=false)=>{
    if(locked.current||active.current?.status==='running')return;
    const ctx=current.current;if(!ctx.engine||ctx.phase!=='connected'||!bridges[ctx.engine]){setProblem('no-counter');return;}
    locked.current=true;setBusy(true);setProblem(null);setServerProblem(null);
    try {
      // Read the account just before the local baseline, to avoid charging the start query to the session.
      let first=await readDebugCounter(ctx.engine);
      // Some engines need one sampling interval before exposing their cumulative totals.
      if(!first){await new Promise(r=>setTimeout(r,1200));first=await readDebugCounter(ctx.engine);}
      if(!first){if(mounted.current)setProblem('no-counter');return;}
      const server:ServerRead=localOnly?{counter:null,error:'no-account'}:await readServer(ctx.subscription);
      if(!mounted.current)return;
      if(!stillConnected(ctx.engine)||current.current.subscription!==ctx.subscription){setProblem('connection-changed');return;}
      if(ctx.subscription&&!localOnly&&!server.counter){
        setServerProblem(server.error);
        append('server','start:'+server.error,ctx.engine);
        return;
      }
      const counter=ctx.subscription&&!localOnly?await readDebugCounter(ctx.engine):first;
      if(!mounted.current)return;
      if(!stillConnected(ctx.engine)||current.current.subscription!==ctx.subscription){setProblem('connection-changed');return;}
      if(!counter){setProblem('no-counter');return;}
      if(!localDelta(first,counter)){setProblem('connection-changed');return;}
      missing.current=0;stopQueued.current=false;
      source.current=localOnly?'':ctx.subscription;
      const at=Date.now();
      save({engine:ctx.engine,start:counter,end:counter,started:at,ended:at,serverStart:server.counter,serverEnd:null,startError:server.error,endError:null,status:'running'});
      append('start','local cumulative counter baseline',ctx.engine);
    }finally{locked.current=false;if(mounted.current)setBusy(false);}
  };
  const sample=async(stop=false)=>{
    const prior=active.current;
    if(!prior||prior.status!=='running')return;
    if(locked.current){if(stop)stopQueued.current=true;return;}
    if(!stillConnected(prior.engine)||(source.current!==''&&current.current.subscription!==source.current)){interrupted(prior);return;}
    locked.current=true;if(stop)setBusy(true);
    try {
      let next=await readDebugCounter(prior.engine);
      if(stop&&(!next||next.at===prior.end.at)&&prior.engine!=='xray'){
        await new Promise(r=>setTimeout(r,2200));
        next=await readDebugCounter(prior.engine);
      }
      if(!mounted.current||active.current!==prior)return;
      if(!stillConnected(prior.engine)||(source.current!==''&&current.current.subscription!==source.current)||next&&!localDelta(prior.end,next)){interrupted(prior);return;}
      if(!next||stop&&prior.engine!=='xray'&&next.at===prior.end.at){if(stop||++missing.current>=3)interrupted(prior);return;}
      missing.current=0;
      const updated:Run={...prior,end:next,ended:next.at===prior.end.at?prior.ended:Date.now(),status:stop?'finished':'running'};
      save(updated);
      if(stop){
        // Freeze the local window before the account query. The server may update asynchronously.
        const end=await readServer(source.current);
        if(mounted.current&&active.current===updated){save({...updated,serverEnd:end.counter,endError:end.error});if(end.error&&source.current)append('server','end:'+end.error,prior.engine);}
        source.current='';append('stop','local cumulative counter end',prior.engine);
      }
    }finally{
      locked.current=false;
      if(stop&&mounted.current)setBusy(false);
      if(stopQueued.current&&mounted.current){stopQueued.current=false;void sample(true);}
    }
  };
  useEffect(()=>{
    if(active.current?.status==='running'&&!stillConnected(active.current.engine))interrupted(active.current);
  },[engine,phase]);
  useEffect(()=>{
    if(run?.status!=='running')return;
    const tick=()=>{if(AppState.currentState==='active')void sample();};
    const timer=setInterval(tick,2200);
    const listener=AppState.addEventListener('change',s=>{if(s==='active')tick();});
    return()=>{clearInterval(timer);listener.remove();};
  },[run?.status]);
  return {events,run,busy,problem,serverProblem,hasAccount:!!subscription,canStart:!!engine&&phase==='connected'&&!!bridges[engine],connected:phase==='connected',supported:!!engine&&!!bridges[engine],engine,
    start,stop:()=>sample(true),clear:()=>setEvents([])};
}
type Debug=ReturnType<typeof useAvaDebug>;
export function AvaDebugPanel({debug,language,layoutTheme,colorScheme,active=true}:{debug:Debug;language:AppLanguage;layoutTheme:LayoutTheme;colorScheme?:ColorScheme;active?:boolean}){
  const p=getLayoutTokens(layoutTheme,colorScheme),rtl=isRtlLanguage(language),t=(fa:string,en:string)=>ui(language,fa,en);
  const [manualStart,setManualStart]=useState(''),[manualEnd,setManualEnd]=useState('');
  const [manual,setManual]=useState(false);
  useEffect(()=>{setManualStart('');setManualEnd('');setManual(false);},[debug.run?.started]);
  const r=debug.run;
  const local=r?localDelta(r.start,r.end):null;
  const mStart=manualBytes(manualStart),mEnd=manualBytes(manualEnd);
  const serverStart=manual?(mStart===null?null:{bytes:mStart,at:r?.started??0}):r?.serverStart??null;
  const serverEnd=manual?(mEnd===null?null:{bytes:mEnd,at:r?.ended??0}):r?.serverEnd??null;
  const diff=r?.status==='finished'&&local?comparison(serverStart,serverEnd,local.total):null;
  const fmt=(n:number)=>n.toLocaleString(formatLocale(language));
  const size=(n:number)=>fmt(n)+' B ('+(n/1e6).toFixed(3)+' MB)';
  const time=(at:number)=>new Date(at).toLocaleTimeString(formatLocale(language));
  const textStyle={color:p.ink,textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  const noteStyle={...textStyle,color:p.muted,fontSize:12,lineHeight:20};
  const btn=(name:string,action:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled}
    onPress={action} style={({pressed})=>[styles.button,{backgroundColor:pressed&&!disabled?p.raised:p.panelAlt,borderColor:p.line,borderRadius:p.controlRadius,opacity:disabled ? .45 : 1}]}><Text style={{color:p.ink,textAlign:'center',fontWeight:'600'}}>{name}</Text></Pressable>;
  const metric=(label:string,value:string)=><View style={[styles.metric,{borderColor:p.line}]}><Text style={noteStyle}>{label}</Text><Text selectable style={[textStyle,{fontSize:15,fontWeight:'600',writingDirection:'ltr',fontVariant:['tabular-nums']}]}>{value}</Text></View>;
  const card={backgroundColor:p.panel,borderColor:p.line,borderRadius:p.surfaceRadius};
  const running=r?.status==='running';
  const phaseLabel:Record<string,string>={connected:t('وصل','Connected'),connecting:t('در حال اتصال','Connecting'),reconnecting:t('اتصال مجدد','Reconnecting'),disconnected:t('قطع','Disconnected'),failed:t('ناموفق','Failed'),unknown:t('نامشخص','Unknown'),unsupported:t('پشتیبانی نمی‌شود','Unsupported')};
  const serverReason=(reason:ServerReadError|null)=>reason==='no-account'?t('حساب اتصال مشخص نیست؛ برای مقایسهٔ خودکار اتصال را از داخل همین ساب برقرار کن.','The connected account is unknown; connect from this subscription in the app.'):reason==='no-usage'?t('سرور شمارندهٔ معتبر مصرف نفرستاد.','The server did not return valid usage counters.'):reason==='network'?t('خواندن مصرف سرور پس از دو تلاش ناموفق بود.','Could not read server usage after two attempts.'):reason==='tls'?t('اعتبار گواهی سرور تأیید نشد.','Server certificate verification failed.'):reason==='rejected'?t('درخواست آمار سرور ناموفق بود.','Server usage request failed.'):t('دریافت خودکار در دسترس نیست.','Automatic usage is unavailable.');
  const eventText=(e:Event)=>e.kind==='server'?t('خطای خواندن مصرف سرور: ','Server usage error: ')+serverReason(e.detail.split(':')[1] as ServerReadError):e.kind==='phase'?(phaseLabel[e.detail]??e.detail):e.kind==='notice'?e.detail:e.kind==='start'?t('شروع رصد','Capture started'):e.kind==='stop'?t('پایان رصد','Capture stopped'):t('رصد ناقص: اتصال یا شمارنده تغییر کرد','Incomplete capture: connection/counter changed');
  return <View style={styles.stack}>
    <AvaLiveTrafficPanel engine={debug.engine} connected={debug.connected} supported={debug.supported} language={language} layoutTheme={layoutTheme} colorScheme={colorScheme} active={active}/>
    <View style={[styles.card,card]}>
      <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('رصد حجم واقعی گوشی','On-device traffic monitor')}</Text>
      <Text style={noteStyle}>{t('اختلاف شمارندهٔ تجمعی موتور VPN، نه تخمین سرعت یا کل مصرف اینترنت گوشی. ابتدا VPN را وصل کن.','Delta of the VPN engine’s cumulative counters, not a speed estimate or whole-device data. Connect the VPN first.')}</Text>
      <Text style={noteStyle}>{t('موتور:','Engine:')} {engineLabels[r?.engine??debug.engine??'']??'—'}</Text>
      {r&&local&&<>
        {metric(t('ارسال','Upload'),size(local.up))}
        {metric(t('دریافت','Download'),size(local.down))}
        {metric(t('مجموع گوشی','On-device total'),size(local.total))}
        <Text style={noteStyle}>{time(r.started)} → {time(r.ended)} · {(local.elapsedMs/1000).toFixed(1)} s · {running?t('در حال رصد','Recording'):r.status==='finished'?t('پایان‌یافته','Finished'):t('ناقص (آخرین نمونه معتبر)','Incomplete (last valid sample)')}</Text>
      </>}
      {btn(debug.busy?t('در حال بررسی…','Checking…'):running?t('پایان رصد','Stop capture'):t('شروع رصد جدید','Start capture'),()=>void (running?debug.stop():debug.start()),debug.busy||(!running&&!debug.canStart))}
      {debug.serverProblem&&<><Text style={noteStyle}>{serverReason(debug.serverProblem)} {t('رصد هنوز شروع نشده است؛ دوباره تلاش کن یا فقط مصرف گوشی را ثبت کن.','Capture has not started; retry or record phone traffic only.')}</Text>
        {btn(t('شروع فقط رصد گوشی','Start local-only capture'),()=>void debug.start(true),debug.busy||!debug.canStart)}</>}
      {!debug.hasAccount&&!running&&<Text style={noteStyle}>{serverReason('no-account')}</Text>}
      {!!debug.problem&&<Text style={noteStyle}>{debug.problem==='no-counter'?t('شمارندهٔ معتبر در دسترس نیست؛ اتصال را بررسی کن.','A valid counter is unavailable. Check the connection.'):t('اتصال در حین شروع تغییر کرد. دوباره تلاش کن.','The connection changed during start. Try again.')}</Text>}
      {!debug.canStart&&!running&&<Text style={noteStyle}>{t('این موتور هنوز شمارندهٔ قابل‌اعتماد برای رصد ندارد یا VPN وصل نیست.','This engine has no reliable capture counter yet, or the VPN is disconnected.')}</Text>}
      <Text style={noteStyle}>{t('Xray: بایت‌های ورودی VPN، شامل مسیرهای مستقیم داخل موتور؛ پروکسی محلی جداگانه شمرده نمی‌شود. WireGuard/AWG: شمارندهٔ انتقال همتا. زمان نمونه‌گیری بعضی موتورها چند ثانیه با دکمهٔ شروع/پایان تفاوت دارد؛ سربار و سیاست محاسبهٔ سرور هم ممکن است متفاوت باشد.','Xray: VPN inbound bytes, including direct routes inside the engine; standalone local proxy traffic is excluded. WireGuard/AWG: peer transfer counters. Some engines sample a few seconds apart; overhead and server accounting can differ.')}</Text>
    </View>
    <View style={[styles.card,card]}>
      <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('مقایسه با گزارش سرور','Server accounting comparison')}</Text>
      <Text style={noteStyle}>{t('اگر اتصال از ساب شناخته‌شده باشد، مصرف تجمعی همان حساب در ابتدا و انتها خوانده می‌شود. در غیر این صورت اعداد دقیق پنل را دستی وارد کن.','For a known connected subscription, account usage is read at start and stop. Otherwise enter exact panel totals manually.')}</Text>
      {metric(t('مصرف اولیهٔ سرور','Server start total'),serverStart?size(serverStart.bytes):'—')}
      {metric(t('مصرف نهایی سرور','Server end total'),serverEnd?size(serverEnd.bytes):'—')}
      {!manual&&serverStart&&<Text style={noteStyle}>{t('زمان خواندن سرور','Server read time')}: {time(serverStart.at)} → {serverEnd?time(serverEnd.at):'—'}</Text>}
      {r?.endError&&r.startError===null&&!manual&&<Text style={noteStyle}>{serverReason(r.endError)} {t('عدد انتها را از پنل در همان بازه وارد کن؛ مقدار حدسی ثبت نمی‌شود.','Enter the end total from the panel for the same window; no estimate is recorded.')}</Text>}
      {r?.status==='finished'&&btn(manual?t('استفاده از گزارش خودکار','Use automatic report'):t('وارد کردن دستی (بایت)','Enter manually (bytes)'),()=>setManual(v=>!v))}
      {manual&&<>
        <TextInput value={manualStart} onChangeText={setManualStart} keyboardType="number-pad" placeholder={t('مصرف تجمعی قبل (بایت)','Starting cumulative bytes')} placeholderTextColor={p.muted} maxLength={16} style={[styles.field,{color:p.ink,borderColor:p.line,backgroundColor:p.panelAlt}]}/>
        <TextInput value={manualEnd} onChangeText={setManualEnd} keyboardType="number-pad" placeholder={t('مصرف تجمعی بعد (بایت)','Ending cumulative bytes')} placeholderTextColor={p.muted} maxLength={16} style={[styles.field,{color:p.ink,borderColor:p.line,backgroundColor:p.panelAlt}]}/>
      </>}
      {diff&&<>
        {metric(t('مصرف سرور در بازه','Server session usage'),size(diff.server))}
        {metric(t('اختلاف (سرور منهای گوشی)','Difference (server minus phone)'),(diff.difference>0?'+':'')+fmt(diff.difference)+' B')}
        {metric(t('درصد اختلاف نسبت به گوشی','Percentage difference relative to phone'),formatTrafficPercent(diff.percent))}
        <Text style={noteStyle}>{t('اگر مصرف گوشی در بازه صفر باشد، درصد اختلاف تعریف نمی‌شود.','If phone usage in this period is zero, percentage difference is undefined.')}</Text>
      </>}
      {r?.status==='finished'&&!diff&&<Text style={noteStyle}>{t('برای مقایسه، دو مقدار معتبر از یک حساب لازم است. ریست یا کاهش شمارنده قابل مقایسه نیست.','Comparison requires two valid totals from the same account. Reset or decreased counters are not comparable.')}</Text>}
      <Text style={noteStyle}>{t('تأخیر ثبت مصرف سرور، دستگاه‌های دیگر روی همان ساب و سربار پروتکل می‌توانند اختلاف ایجاد کنند.','Server reporting delay, other devices on the same subscription and protocol overhead can create differences.')}</Text>
    </View>
    <AvaTrafficHistoryPanel language={language} layoutTheme={layoutTheme} colorScheme={colorScheme} active={active} />
    <View style={[styles.card,card]}>
      <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('لاگ برنامه','App logs')}</Text>
      <Text style={noteStyle}>{t('۲۰۰ رویداد آخر اتصال، خطاهای رابط و رصد؛ فقط در حافظهٔ گوشی، بدون ثبت رمز، لینک ساب یا محتوای ترافیک.','Last 200 connection, UI-error and capture events; in memory on this phone only, without passwords, subscription links or traffic content.')}</Text>
      <View style={[styles.actions,{flexDirection:rtl?'row-reverse':'row'}]}>{btn(t('اشتراک گزارش','Share report'),()=>void Share.share({message:[
        'AvaRoute debug',...debug.events.map(e=>new Date(e.at).toISOString()+' '+(engineLabels[e.engine]??'')+' '+eventText(e)),
        ...(r&&local?['Traffic '+r.status+' '+(engineLabels[r.engine]??'')+' '+local.up+' B up / '+local.down+' B down / '+local.total+' B total; sampled duration '+(local.elapsedMs/1000).toFixed(1)+' s; '+new Date(r.started).toISOString()+' → '+new Date(r.ended).toISOString(),...(diff?['Server delta '+diff.server+' B; difference '+diff.difference+' B; percentage relative to phone '+formatTrafficPercent(diff.percent)]:[])]:[])
      ].join('\n')}).catch(()=>undefined),!debug.events.length&&!r)}
      {btn(t('پاک کردن لاگ','Clear logs'),debug.clear,!debug.events.length)}</View>
      {debug.events.slice().reverse().map((e,i)=><Text key={e.at+':'+i} selectable style={[noteStyle,{borderTopWidth:StyleSheet.hairlineWidth,borderColor:p.line,paddingTop:6}]}>{time(e.at)} · {engineLabels[e.engine]??''} · {eventText(e)}</Text>)}
      {!debug.events.length&&<Text style={noteStyle}>{t('هنوز رویدادی ثبت نشده.','No events recorded yet.')}</Text>}
    </View>
  </View>;
}
const styles=StyleSheet.create({stack:{gap:12},card:{borderWidth:1,padding:14,gap:10},heading:{fontSize:17,fontWeight:'600'},metric:{borderTopWidth:StyleSheet.hairlineWidth,paddingTop:8,gap:4},button:{minHeight:44,borderWidth:1,justifyContent:'center',paddingHorizontal:12,paddingVertical:8},actions:{direction:'ltr',flexDirection:'row',flexWrap:'wrap',gap:8},field:{borderWidth:1,borderRadius:8,minHeight:44,paddingHorizontal:10}});
