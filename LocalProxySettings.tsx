import {isRtlLanguage, ui, type AppLanguage} from './AppLanguage';
import {componentText, type ComponentLabel} from './ComponentTranslations';
import React,{useEffect,useState} from 'react';
import {AppState,NativeModules,Platform,Pressable,StyleSheet,View} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import {ControlLabel,Text,TextInput} from './AvaText';
import {getLayoutTokens,type ColorScheme,type LayoutTheme} from './AvaTheme';
import {useXraySettings} from './XraySettings';

type LanStatus={supported:boolean;state:string;addresses:string[];socks:number;http:number;username?:string;password?:string};
const lanBridge=NativeModules.AvaLocalProxy as undefined|{lanStatus?():Promise<LanStatus>};
export function sameLanStatus(a:LanStatus|null,b:LanStatus|null):boolean{
  if(a===b)return true;
  if(!a||!b)return false;
  return a.supported===b.supported&&a.state===b.state&&a.socks===b.socks&&a.http===b.http&&
    a.username===b.username&&a.password===b.password&&
    a.addresses.length===b.addresses.length&&a.addresses.every((addr,i)=>addr===b.addresses[i]);
}
function normalizePort(input:string) {
  return input.trim().replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d.charCodeAt(0)>=0x6f0?0x6f0:0x660)));
}
function parsePort(input:string) {
  const clean=normalizePort(input);
  const number=Number(clean);
  return /^\d{4,5}$/.test(clean)&&number>=1024&&number<=65535?number:null;
}
export default function LocalProxySettings({layoutTheme,colorScheme,language='fa',active=true}:{layoutTheme:LayoutTheme;colorScheme?:ColorScheme;language?:AppLanguage;active?:boolean}){
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);
  const textDirection = {textAlign:rtl?'right' as const:'left' as const, writingDirection:rtl?'rtl' as const:'ltr' as const};
  const rowDirection = {flexDirection:rtl?'row-reverse' as const:'row' as const};

  const {localProxy,setLocalProxy}=useXraySettings();
  const [expanded,setExpanded]=useState(false);
  const [enabled,setEnabled]=useState(localProxy.enabled);
  const [socks,setSocks]=useState(String(localProxy.socks));
  const [http,setHttp]=useState(String(localProxy.http));
  const [lan,setLan]=useState(localProxy.lan);
  const [lanStatus,setLanStatus]=useState<LanStatus|null>(null);
  const [lanProbed,setLanProbed]=useState(false);
  const [focusedField,setFocusedField]=useState<'SOCKS5'|'HTTP'|null>(null);
  const lanSupported=Platform.OS==='android'&&Number(Platform.Version)>=30&&!!lanBridge?.lanStatus;
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState<{text:string;error?:boolean}|null>(null);
  useEffect(()=>{
    setEnabled(localProxy.enabled);setSocks(String(localProxy.socks));setHttp(String(localProxy.http));setLan(localProxy.lan);
  },[localProxy]);
  useEffect(()=>{
    if(!expanded||!localProxy.enabled||!localProxy.lan||!lanBridge?.lanStatus){
      setLanStatus(null);
      setLanProbed(false);
      return;
    }
    if(!active)return;
    let current=true;
    let inFlight=false;
    const update=()=>{
      if(!current||inFlight||AppState.currentState!=='active')return;
      inFlight=true;
      void lanBridge.lanStatus!().then(status=>{
        if(!current)return;
        setLanProbed(true);
        setLanStatus(prev=>sameLanStatus(prev,status)?prev:status);
      }).catch(()=>{
        if(current)setLanProbed(true);
      }).finally(()=>{inFlight=false;});
    };
    update();
    const timer=setInterval(update,2000);
    const appSub=AppState.addEventListener('change',state=>{if(state==='active')update();});
    return()=>{current=false;clearInterval(timer);appSub.remove();};
  },[active,expanded,localProxy.enabled,localProxy.lan,localProxy.socks,localProxy.http]);
  const palette=getLayoutTokens(layoutTheme,colorScheme);
  const control={borderRadius:palette.controlRadius,backgroundColor:palette.panelAlt,borderColor:palette.line};
  const save=async()=>{
    if(saving)return;
    const s=parsePort(socks),h=parsePort(http);
    if(enabled&&(!s||!h||s===h)){
      setNotice({error:true,text:t("دو پورت متفاوت بین ۱۰۲۴ تا ۶۵۵۳۵ وارد کن.")});return;
    }
    setSaving(true);setNotice(null);
    try{
      await setLocalProxy(s && h && s!==h ? {enabled,socks:s,http:h,lan:enabled&&lan&&lanSupported} : {...localProxy,enabled,lan:false});
      setNotice({text:t("ذخیره شد. از اتصال بعدی اعمال می‌شه.")});
    }catch{setNotice({error:true,text:t("تنظیمات ذخیره نشد. دوباره امتحان کن.")});}
    finally{setSaving(false);}
  };
  return <View style={[styles.card,{borderRadius:palette.surfaceRadius,borderColor:palette.line,backgroundColor:palette.panel}]}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}} onPress={()=>setExpanded(!expanded)}
      style={({pressed})=>[styles.header,rowDirection,control,pressed&&styles.pressed]}>
      <Text style={[styles.title,textDirection,{color:palette.ink,flex:1}]}>{t("پروکسی محلی")}</Text>
      <View style={[styles.headerMeta,rowDirection]}>
        <View style={[styles.statusBadge,{backgroundColor:localProxy.enabled?palette.accentSoft:palette.panel,borderColor:localProxy.enabled?palette.accent:palette.line}]}>
          <Text style={[styles.statusText,{color:localProxy.enabled?palette.accent:palette.muted}]}>{localProxy.enabled?t("روشن"):t("خاموش")}</Text>
        </View>
        <Svg accessible={false} width={16} height={16} viewBox="0 0 24 24">
          <Path d={expanded?'m6 15 6-6 6 6':'m6 9 6 6 6-6'} fill="none" stroke={palette.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/>
        </Svg>
      </View>
    </Pressable>
    {expanded&&<>
      <Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("پروکسی فقط هنگام اتصال VPN در دسترس است. برای تغییر پورت‌های محلی Xray دوباره وصل کن.")}</Text>
      <Pressable accessibilityRole="switch" accessibilityLabel={t("فعال‌سازی پروکسی محلی")} accessibilityState={{checked:enabled,disabled:saving}}
        disabled={saving} onPress={()=>{setEnabled(!enabled);if(enabled)setLan(false);setNotice(null);}} style={({pressed})=>[styles.header,rowDirection,control,enabled&&{backgroundColor:palette.accentSoft,borderColor:palette.accent},pressed&&!saving&&styles.pressed]}>
        <Text style={[styles.title,textDirection,{color:palette.ink,flex:1}]}>{t("فعال‌سازی")}</Text><Text style={{color:enabled?palette.accent:palette.muted,fontWeight:'600'}}>{enabled?t("روشن"):t("خاموش")}</Text>
      </Pressable>
      {enabled&&<>
        <Text selectable style={[styles.address,{color:palette.ink}]}>127.0.0.1</Text>
        <View style={[styles.fields,rowDirection]}>
          {([['SOCKS5',socks,setSocks],['HTTP',http,setHttp]] as const).map(([label,value,setter])=>
            <View key={label} style={styles.field}>
              <Text style={[styles.title,textDirection,{color:palette.ink}]}>{t("پورت ")+label}</Text>
              <TextInput value={value} onChangeText={v=>{setter(v);setNotice(null);}} accessibilityLabel={t("پورت ")+label} maxLength={5}
                onFocus={()=>setFocusedField(label)} onBlur={()=>setFocusedField(curr=>curr===label?null:curr)}
                keyboardType="number-pad" editable={!saving} style={[styles.input,control,{color:palette.ink,backgroundColor:palette.field,fontFamily:'monospace',writingDirection:'ltr',borderColor:focusedField===label?palette.accent:palette.line,borderWidth:focusedField===label?1.5:1}]} />
            </View>)}
        </View>
        <Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("آدرس بالا فقط برای برنامه‌های همین گوشی است. پروکسی فقط TCP است.")}</Text>
        <Pressable accessibilityRole="switch" accessibilityLabel={t("دسترسی هات‌اسپات / شبکهٔ محلی")} accessibilityState={{checked:lan,disabled:!lanSupported||saving}}
          disabled={!lanSupported||saving} onPress={()=>{setLan(!lan);setNotice(null);}}
          style={({pressed})=>[styles.header,rowDirection,control,lan&&{backgroundColor:palette.accentSoft,borderColor:palette.accent},pressed&&styles.pressed,!lanSupported&&{opacity:.55}]}>
          <Text style={[styles.title,textDirection,{color:palette.ink,flex:1}]}>{t("دسترسی هات‌اسپات / شبکهٔ محلی")}</Text>
          <Text style={{color:lan?palette.accent:palette.muted,fontWeight:'600'}}>{lan?t("روشن"):t("خاموش")}</Text>
        </Pressable>
        {!lanSupported&&<Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("برای دسترسی شبکهٔ محلی، اندروید ۱۱ یا جدیدتر لازم است.")}</Text>}
        {lan&&<Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("فقط دستگاه‌های همان شبکهٔ خصوصی با نام کاربری و گذرواژه دسترسی دارند. گذرواژه در شبکهٔ محلی رمزگذاری نمی‌شود؛ فقط شبکهٔ مطمئن. تنظیمات VPN تغییر نمی‌کند.")}</Text>}
        {lan&&localProxy.lan&&<View style={[styles.lanCard,control]}>
          <Text style={[styles.title,textDirection,{color:palette.ink}]}>{t("دسترسی از دستگاه دیگر")}</Text>
          <Text style={[styles.note,textDirection,{color:lanStatus?.state==='running'?palette.success:palette.muted}]}>{!lanProbed&&!lanStatus?ui(language,'در حال بررسی وضعیت شبکهٔ محلی…','Checking local network status…'):
            lanStatus?.state==='running'?t("پروکسی شبکهٔ محلی فعال است"):
            lanStatus?.state==='no-interface'?t("هات‌اسپات یا وای‌فای خصوصی قابل شناسایی نیست."):
            lanStatus?.state==='port-unavailable'?t("پورت شبکهٔ محلی در دسترس نیست."):
            t("منتظر VPN هستم. اگر فیلتر برنامه روشن است، AvaRoute باید در برنامه‌های مجاز VPN باشد.")}</Text>
          {lanStatus?.state==='running'&&<>{lanStatus.addresses.map(address=><View key={address} style={styles.lanAddresses}>
            <Text selectable style={[styles.lanValue,{color:palette.ink}]}>SOCKS5: {address}:{lanStatus.socks}</Text>
            <Text selectable style={[styles.lanValue,{color:palette.ink}]}>HTTP: {address}:{lanStatus.http}</Text>
          </View>)}
          <Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("نام کاربری / گذرواژهٔ موقت")}</Text>
          <Text selectable style={[styles.lanValue,{color:palette.ink}]}>{lanStatus.username}</Text>
          <Text selectable style={[styles.lanValue,{color:palette.ink}]}>{lanStatus.password}</Text>
          <Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("در صورت قطع VPN یا تغییر شبکه، گذرواژه عوض می‌شود.")}</Text>
          </>}
        </View>}
        {lan&&<Text style={[styles.note,textDirection,{color:palette.muted}]}>{t("روی دستگاه دیگر این IP و پورت‌ها را دستی به‌عنوان پروکسی وارد کن. ترافیک خودکار هات‌اسپات و حالت DNS تنها پشتیبانی نمی‌شوند.")}</Text>}
      </>}
      <Pressable accessibilityRole="button" disabled={saving} accessibilityState={{disabled:saving}} onPress={()=>void save()}
        style={({pressed})=>[styles.save,{backgroundColor:palette.accent,borderRadius:palette.controlRadius},pressed&&!saving&&styles.pressed,saving&&{opacity:.55}]}>
        <ControlLabel style={[styles.title,textDirection,{color:palette.actionInk,textAlign:'center'}]}>{saving?t("در حال ذخیره…"):t("ذخیرهٔ پروکسی محلی")}</ControlLabel>
      </Pressable>
      {!!notice&&<Text accessibilityLiveRegion="polite" style={[styles.note,textDirection,{color:notice.error?palette.danger:palette.success}]}>{notice.text}</Text>}
    </>}
  </View>;
}
const styles=StyleSheet.create({
  card:{padding:16,borderWidth:1,gap:12},
  title:{fontSize:15,lineHeight:22,fontWeight:'600',textAlign:'right'},
  note:{fontSize:13,lineHeight:21,textAlign:'right'},
  header:{direction:'ltr',flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',paddingHorizontal:12,minHeight:48,borderWidth:1,gap:8},
  headerMeta:{direction:'ltr',alignItems:'center',gap:8,flexShrink:0},
  statusBadge:{paddingHorizontal:8,paddingVertical:3,borderRadius:8,borderWidth:1},
  statusText:{fontSize:11.5,lineHeight:16,fontWeight:'600'},
  pressed:{opacity:.78},
  address:{textAlign:'center',writingDirection:'ltr',fontFamily:'monospace',fontSize:17,lineHeight:24,fontWeight:'600',fontVariant:['tabular-nums']},
  lanValue:{textAlign:'center',writingDirection:'ltr',fontFamily:'monospace',fontSize:15,lineHeight:22,fontWeight:'600',fontVariant:['tabular-nums']},
  fields:{direction:'ltr',flexDirection:'row-reverse',gap:12},
  field:{flex:1,minWidth:0,gap:6},
  input:{borderWidth:1,minHeight:48,padding:10,textAlign:'center',writingDirection:'ltr'},
  lanCard:{padding:12,borderWidth:1,gap:8},
  lanAddresses:{gap:4,paddingVertical:4},
  save:{minHeight:48,justifyContent:'center',alignItems:'center',padding:10},
});
