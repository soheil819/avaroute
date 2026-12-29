import React, {useEffect, useRef, useState} from 'react';
import {Alert, AppState, NativeModules, Platform, Pressable, Switch, View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {Text, TextInput} from './AvaText';
import type {LayoutPalette} from './AvaTheme';

type Zone = {
  state:string; zone:string; auto:boolean; target?:string; previous?:string;
  wasAuto:boolean; paired:boolean; verified:boolean; wireless:boolean;
};
const api = NativeModules.AvaExitZone as {
  session(active:boolean):void;
  status():Promise<Zone>;
  pair(port:number, code:string):Promise<boolean>;
  pairingNotification():Promise<boolean>;
  verify(port:number):Promise<boolean>;
  forget():Promise<boolean>;
  settings(developer:boolean):Promise<boolean>;
} | undefined;
const available = Platform.OS === 'android' && Number(Platform.Version) >= 30 && !!api;
const key = 'avaroute.exitZone.v1';
const sameZone = (a: Zone | undefined, b: Zone) =>
  !!a && a.state === b.state && a.zone === b.zone && a.auto === b.auto && a.target === b.target &&
  a.previous === b.previous && a.wasAuto === b.wasAuto && a.paired === b.paired &&
  a.verified === b.verified && a.wireless === b.wireless;
export function useExitTimeZone(session:number|null, visible:boolean) {
  const [enabled,setEnabled] = useState(false);
  const [info,setInfo] = useState<Zone>();
  const [fault,setFault] = useState(false);
  const edited = useRef(false);
  const started = useRef<number|null>(null);
  const refresh = async () => {
    if (!available) return;
    try {
      const next = await api!.status();
      setInfo(prev => sameZone(prev, next) ? prev : next);
    } catch { setFault(true); }
  };
  useEffect(()=>{
    if (available) void AsyncStorage.getItem(key).then(v=>{
      if (!edited.current) setEnabled(v==='1');
    }).catch(()=>setFault(true));
  },[]);
  useEffect(()=>{
    if (!available || !enabled) return;
    if (session !== null) api!.session(true);
    else if (started.current !== null) api!.session(false);
    started.current = session;
    // The native service observes VPN loss even if Recents destroys this host.
  },[enabled,session]);
  useEffect(()=>{
    if (!available || !visible) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (AppState.currentState==='active') await refresh();
      if (live) timer = setTimeout(poll, 1800);
    };
    void poll();
    const sub = AppState.addEventListener('change', state=>{if(state==='active') void refresh();});
    return ()=>{live=false;clearTimeout(timer);sub.remove();};
  },[visible, enabled]);
  const change = (value:boolean) => {
    edited.current = true;
    if (!value) {
      started.current = null;
      api!.session(false);
    }
    setEnabled(value);
    void AsyncStorage.setItem(key,value?'1':'0').then(()=>setFault(false)).catch(()=>setFault(true));
  };
  return {enabled,info,fault,change,refresh};
}

const digits = (s:string) => s.replace(/[۰-۹٠-٩]/g,c=>String(c.charCodeAt(0)&15)).replace(/[^0-9]/g,'');
export function ExitTimeZoneCard({sync,p,fa,rtl}:{
  sync: ReturnType<typeof useExitTimeZone>;p:LayoutPalette;fa:boolean;rtl:boolean;
}) {
  const [expanded,setExpanded] = useState(false);
  const [pairPort,setPairPort] = useState('');
  const [code,setCode] = useState('');
  const [port,setPort] = useState('');
  const [busy,setBusy] = useState(false);
  const [note,setNote] = useState('');
  const [operation,setOperation] = useState<'pair'|'verify'|null>(null);
  const [failed,setFailed] = useState(false);
  if (!available) return null;
  const {enabled,info,change} = sync;
  const t=(a:string,b:string)=>fa?a:b;
  const title=t('منطقهٔ زمانی خروجی VPN','VPN exit time zone');
  const align=fa?'right':'left';
  const dir=fa?'rtl':'ltr';
  const line=(s:string,color=p.muted)=><Text style={{textAlign:align,writingDirection:dir,color,fontSize:13.5,lineHeight:22}}>{s}</Text>;
  const button=(label:string,action:()=>void,disabled=false)=><Pressable accessibilityRole="button"
    accessibilityState={{disabled:disabled||busy}} disabled={disabled||busy} onPress={action}
    style={({pressed})=>[{opacity:disabled||busy?0.5:pressed?0.78:1,minHeight:44,justifyContent:'center',paddingVertical:10,paddingHorizontal:12,
      borderRadius:p.controlRadius,backgroundColor:p.accentSoft}]}>
    <Text style={{color:p.accent,fontSize:14,textAlign:'center',fontWeight:'600'}}>{label}</Text>
  </Pressable>;
  const input=(label:string,value:string,set:(v:string)=>void,secret=false)=><TextInput
    accessibilityLabel={label} placeholder={label} placeholderTextColor={p.muted} value={value}
    onChangeText={v=>set(digits(v))} secureTextEntry={secret} maxLength={secret?6:5}
    keyboardType="number-pad" autoComplete="off" importantForAutofill="no" editable={!busy}
    style={{backgroundColor:p.field,borderWidth:1,borderColor:p.line,borderRadius:p.controlRadius,
      color:p.ink,textAlign:'left',writingDirection:'ltr',fontFamily:'monospace',paddingHorizontal:12,minHeight:48}}/>;
  const run=async (action:()=>Promise<boolean>,message:string,kind:'pair'|'verify'|null=null)=>{
    setBusy(true);setNote('');setOperation(kind);setFailed(false);
    try {
      if (!await action()) throw Error();
      await sync.refresh();
      setNote(message);
      if (kind) Alert.alert(title,message);
    } catch (error) {
      const code=(error as {code?:string})?.code;
      const detail=code==='E_ZONE_TLS'?t('خطای TLS یا کلید محلی.','TLS or local key error.'):
        code==='E_ZONE_TIMEOUT'?t('زمان انتظار اتصال تمام شد.','Connection timed out.'):
        code==='E_ZONE_CONNECT'?t('درگاه قابل دسترسی نیست؛ پنجره جفت‌سازی را باز نگه دارید.','Port unreachable; keep the pairing dialog open.'):
        code==='E_ZONE_AUTH'?t('مجوز اتصال یا جفت‌سازی تأیید نشد.','Pairing or connection authorization failed.'):
        t('عملیات انجام نشد. اشکال‌زدایی بی‌سیم، درگاه و کد را بررسی کنید.','Could not complete the action. Check Wireless debugging, the port and pairing code.');
      setFailed(true);setNote(detail);
      if (kind) Alert.alert(title,detail);
    }
    finally {setBusy(false);}
  };
  const labels:Record<string,string>={
    idle:t('در انتظار اتصال VPN از آواروت','Waiting for an AvaRoute VPN connection'),
    looking:t('در حال بررسی منطقهٔ خروجی…','Looking up the exit time zone…'),
    matched:t('منطقهٔ زمانی گوشی با خروجی یکسان است.','Phone and exit time zones match.'),
    manual:t('برای تغییر دستی، فقط منطقهٔ زمانی خودکار را خاموش و منطقهٔ خروجی را انتخاب کنید.','For manual setup, disable automatic time zone and select the exit zone.'),
    applying:t('در حال اعمال منطقهٔ زمانی…','Applying time zone…'),
    foreground:t('برای شروع، آواروت را باز کنید و دوباره وصل شوید.','Open AvaRoute and reconnect.'),
    lookupError:t('منطقهٔ خروجی مشخص نشد. تلاش مجدد…','Exit zone unavailable. Retrying…'),
    access:t('اتصال محلی برقرار نشد. درگاه اتصال را دوباره بررسی کنید.','Local connection unavailable. Check the connection port.'),
    restore:t('بازگردانی کامل نشده. دسترسی را وصل کنید یا تنظیم قبلی را دستی برگردانید.','Restore pending. Reconnect local access or restore the previous setting manually.'),
  };
  const restore=info?.state==='restore';
  const automatic=t('خودکار','Automatic');
  return <View style={{padding:16,borderRadius:p.surfaceRadius,borderColor:p.line,borderWidth:1,backgroundColor:p.panel,gap:9}}>
    <View style={{direction:'ltr',flexDirection:fa?'row-reverse':'row',alignItems:'center',gap:12}}>
      <Text style={{flex:1,color:p.ink,textAlign:align,writingDirection:dir,fontSize:15,fontWeight:'600'}}>{title}</Text>
      <Switch testID="ava-zone-toggle" accessibilityLabel={title} value={enabled} onValueChange={change}
        trackColor={{false:p.line,true:p.accentSoft}} thumbColor={enabled?p.accent:p.muted}/>
    </View>
    {line(t('منطقهٔ زمانی کل گوشی از IP خروجی با GeoJS مشخص می‌شود. در حالت خودکار با خاموش کردن گزینه یا قطع VPN، تنظیم قبلی برمی‌گردد. ساعت و تاریخ تغییر نمی‌کنند.',
      'GeoJS uses the exit IP to identify the phone time zone. Automatic mode restores your previous settings on disconnect or disable. The system clock is unchanged.'))}
    {sync.fault && line(t('خطا در خواندن یا ذخیرهٔ تنظیمات','Could not load or save settings'),p.danger)}
    {info && (enabled||restore||info.verified) && <>
      {line(t('گوشی: ','Phone: ')+info.zone+(info.auto?' · '+automatic:''),p.ink)}
      {info.target && line(t('خروجی: ','Exit: ')+info.target,p.accent)}
      {info.previous && line(t('تنظیم قبلی: ','Previous: ')+info.previous+(info.wasAuto?' · '+automatic:''),p.ink)}
      {(enabled||restore) && line(labels[info.state]??'',restore?p.danger:p.ink)}
      {button(t('تنظیمات تاریخ و ساعت','Date & time settings'),()=>void run(()=>api!.settings(false),''))}
    </>}
    {button(expanded?t('بستن تنظیمات اتصال محلی','Close local setup'):t('راه‌اندازی خودکار روی همین گوشی','Set up automatic sync on this phone'),()=>{
      setExpanded(!expanded);setNote('');setOperation(null);setCode('');
    })}
    {expanded && <>
      {line(t('جفت‌سازی ADB دسترسی گسترده به گوشی می‌دهد. آواروت فقط از اتصال محلی برای تنظیم منطقهٔ زمانی استفاده می‌کند. تا بازگشت تنظیم قبلی، Wi-Fi و اشکال‌زدایی بی‌سیم را روشن نگه دارید.',
        'ADB pairing grants broad device access. AvaRoute uses the local connection only for the time zone. Keep Wi-Fi and Wireless debugging on until restoration finishes.'),p.ink)}
      {line(t('۱. در گزینه‌های توسعه‌دهنده، Wireless debugging را روشن کنید. در نمای دوپنجره‌ای کنار آواروت، Pair device with pairing code را بزنید و پنجره را باز نگه دارید.',
        '1. Enable Wireless debugging in Developer options. In split screen next to AvaRoute, choose Pair device with pairing code and keep the dialog open.'))}
      {line(t('روش ساده‌تر: اعلان جفت‌سازی را بسازید، پنجره Pair را باز نگه دارید و در اعلان شماره درگاه و کد را با فاصله وارد کنید.','Easier setup: create the pairing notification, keep the Pair dialog open and reply with the pairing port and code separated by a space.'))}
      {button(t('جفت‌سازی با اعلان','Pair using notification'),()=>void run(async()=>{
        if(!await api!.pairingNotification())throw Error();
        return api!.settings(true);
      },t('اعلان آماده است؛ پنجره Pair را باز کنید.','Notification ready; open the Pair dialog.')))}
      {button(t('گزینه‌های توسعه‌دهنده','Developer options'),()=>void run(()=>api!.settings(true),''))}
      {info?.paired && line(t('جفت‌سازی قبلی ثبت شده. اگر درگاه عوض شده، فقط مرحلهٔ دوم را انجام دهید.','Previously paired. If the port changed, repeat only step 2.'),p.success)}
      {input(t('درگاه پنجرهٔ جفت‌سازی','Pairing dialog port'),pairPort,setPairPort)}
      {input(t('کد شش‌رقمی','Six-digit code'),code,setCode,true)}
      {button(t('تأیید جفت‌سازی','Confirm pairing'),()=>{
        const value=code;setCode('');
        void run(()=>api!.pair(+pairPort,value),t('جفت‌سازی انجام شد. درگاه اتصال را وارد کنید.','Paired. Enter the connection port.'),'pair');
      },code.length!==6||+pairPort<1024||+pairPort>65535)}
      {operation==='pair' && (busy||!!note) && line(busy?t('در حال جفت‌سازی…','Pairing…'):note,failed?p.danger:p.ink)}
      {line(t('۲. در صفحهٔ اصلی Wireless debugging، عدد بعد از دو نقطه در IP address & port را وارد کنید. این درگاه با درگاه جفت‌سازی فرق دارد.',
        '2. Use the port after the colon in IP address & port on the main Wireless debugging page. This differs from the pairing port.'))}
      {input(t('درگاه اتصال','Connection port'),port,setPort)}
      {button(t('بررسی و فعال‌سازی دسترسی','Verify and enable access'),()=>void run(()=>api!.verify(+port),
        t('اتصال محلی تأیید شد.','Local connection verified.'),'verify'),+port<1024||+port>65535)}
      {operation==='verify' && (busy||!!note) && line(busy?t('در حال بررسی اتصال…','Verifying…'):note,failed?p.danger:p.ink)}
      {info?.verified && line(t('درگاه ذخیره شده است.','Connection port saved.'),p.success)}
      {operation===null && !!note && line(note,failed?p.danger:p.ink)}
      {info?.paired && !enabled && !info.previous && button(t('حذف کلید محلی','Remove local key'),()=>Alert.alert(title,
        t('برای لغو دسترسی از سمت گوشی، آواروت را در Wireless debugging هم فراموش کنید.','Also forget AvaRoute in Wireless debugging to revoke the device authorization.'),[
          {text:t('لغو','Cancel'),style:'cancel'},{text:t('حذف','Remove'),onPress:()=>void run(()=>api!.forget(),'')},
        ]))}
    </>}
  </View>;
}
