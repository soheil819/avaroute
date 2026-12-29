import {isRtlLanguage, type AppLanguage} from './AppLanguage';
import {componentText, type ComponentLabel} from './ComponentTranslations';
import React,{useEffect,useRef,useState} from 'react';
import {Keyboard,NativeModules,Pressable,StyleSheet,View} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import {Text,TextInput} from './AvaText';
import type {ActiveLayoutPalette} from './AvaTheme';
import {emptyExtraProfile,extraProfileArgs,type ExtraEngine,type ExtraInputs} from './ExtraVpnProfiles';

const filePicker = NativeModules.AvaVpnFilePicker as {pickConfig(): Promise<string|null>} | undefined;
type SavedOpenVpn = {config:string; username:string; hasPassword:boolean};
const openVpnStorage = NativeModules.AvaOpenVpn as {
  prepareProfile?(config:string): Promise<{config:string;username:string;password:string}>;
  loadSavedProfile?(): Promise<SavedOpenVpn|null>;
  saveProfile?(config:string,username:string,password:string): Promise<SavedOpenVpn>;
  forgetProfile?(): Promise<boolean>;
} | undefined;


export default function ExtraVpnPanel({id,palette,busy,onConnect,onSavedChanged,initialOpenVpn,language='fa'}: {
  id:ExtraEngine; palette:ActiveLayoutPalette; busy:boolean; onConnect:(args:string[])=>Promise<void>; onSavedChanged?:()=>void; initialOpenVpn?:{config:string;username:string}|null; language?:AppLanguage;
}) {
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);

  const brief: Record<ExtraEngine,string> = {
    openvpn:t("فایل .ovpn نوع TUN رو وارد کن. گواهی و کلیدها باید داخل فایل باشن و تأیید گواهی سرور فعال باشه."),
    amneziawg:t("فایل .conf سازگار با AmneziaWG رو وارد کن. پارامترهای مخصوص سرور باید در کانفیگ باشن."),
    l2tp:t("برای اتصال L2TP/IPsec، کلید اشتراکی IPsec و اطلاعات ورود لازم است. اتصال بدون رمزنگاری مجاز نیست."),
    sstp:t("به سرور SSTP با گواهی معتبر وصل می‌شه."),
    ssh:t("این حالت تونل IP می‌سازه، نه پروکسی SOCKS. سرور باید از قبل برای TUN و مسیریابی تنظیم شده باشه."),
  };
  const [values,setValues] = useState<ExtraInputs>(()=>initialOpenVpn?{...emptyExtraProfile,...initialOpenVpn}:emptyExtraProfile);
  const [showConfig,setShowConfig]=useState(false);
  const [rememberOnConnect,setRememberOnConnect]=useState(false);
  const [pickBusy,setPickBusy] = useState(false);
  const [error,setError] = useState('');
  const [saved,setSaved] = useState<SavedOpenVpn|null>(null);
  const [hasSavedSlot,setHasSavedSlot] = useState(false);
  const [storageBusy,setStorageBusy] = useState(id==='openvpn' && !initialOpenVpn && Boolean(openVpnStorage?.loadSavedProfile));
  const [storageMessage,setStorageMessage] = useState('');
  const [focusedKey,setFocusedKey] = useState<keyof ExtraInputs|null>(null);
  const importing = useRef(false);
  const storageLocked = useRef(storageBusy);
  const live = useRef(true);
  useEffect(()=>{
    live.current=true;
    let current=true;
    if (id==='openvpn' && !initialOpenVpn && openVpnStorage?.loadSavedProfile) {
      storageLocked.current=true;
      setStorageBusy(true);
      void openVpnStorage.loadSavedProfile().then(profile=>{
        if (!current || !profile) return;
        setSaved(profile);
        setHasSavedSlot(true);
        setValues(v=>({...v,config:profile.config,username:profile.username,password:''}));
      }).catch(()=>{
        if (!current) return;
        setHasSavedSlot(true); // Offer removing unreadable data, including an invalidated key.
        setError(componentText(language,"پروفایل ذخیره‌شدهٔ OpenVPN در دسترس نیست."));
      }).finally(()=>{
        if (!current) return;
        storageLocked.current=false;
        setStorageBusy(false);
      });
    }
    return ()=>{current=false;live.current=false;};
    // Load once per OpenVPN setup mount. A language change cannot overwrite current edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[id]);
  const locked = busy || pickBusy || storageBusy;
  const matchingSecret = id==='openvpn' && !!saved?.hasPassword &&
    saved.config.trim() === values.config.trim() && saved.username === values.username && !values.password;
  const prepareOpenVpnArgs = async (args:string[]) => {
    if (!openVpnStorage?.prepareProfile) return args;
    const imported=await openVpnStorage.prepareProfile(args[0]);
    // Credentials from a pasted inline block belong to that profile. Never mix them
    // with values previously typed for another config.
    return [imported.config,imported.username || args[1],imported.password || args[2]];
  };
  const save = async () => {
    if (locked || storageLocked.current || importing.current || !openVpnStorage?.saveProfile) return;
    const args=extraProfileArgs('openvpn',values);
    if (!args) { setError(t("فیلدهای لازم رو کامل کن.")); return; }
    storageLocked.current=true;setStorageBusy(true);setError('');setStorageMessage('');Keyboard.dismiss();
    try {
      const prepared=await prepareOpenVpnArgs(args);
      const current=await openVpnStorage.saveProfile(prepared[0],prepared[1],prepared[2]);
      if (!live.current) return;
      setSaved(current);setHasSavedSlot(true);onSavedChanged?.();
      setValues(v=>({...v,config:current.config,username:current.username,password:''}));
      setStorageMessage(t("پروفایل OpenVPN روی این گوشی ذخیره شد."));
    } catch (issue) {
      if (!live.current) return;
      const code=(issue as {code?:string})?.code;
      setError(t(code==='E_OVPN_CREDENTIALS' ? "نام کاربری و گذرواژهٔ این پروفایل را وارد کن."
        : code==='E_OVPN_PROFILE' ? "فایل OpenVPN معتبر نیست یا پشتیبانی نمی‌شود."
          : "پروفایل OpenVPN ذخیره نشد."));
    } finally { storageLocked.current=false;if(live.current)setStorageBusy(false); }
  };
  const forget = async () => {
    if (locked || storageLocked.current || importing.current || !openVpnStorage?.forgetProfile) return;
    storageLocked.current=true;setStorageBusy(true);setError('');setStorageMessage('');Keyboard.dismiss();
    try {
      await openVpnStorage.forgetProfile();
      if (!live.current) return;
      setSaved(null);setHasSavedSlot(false);setRememberOnConnect(false);setShowConfig(false);onSavedChanged?.();
      setValues(v=>({...v,config:'',username:'',password:''}));
      setStorageMessage(t("پروفایل ذخیره‌شدهٔ OpenVPN حذف شد."));
    } catch { if(live.current)setError(t("حذف پروفایل ذخیره‌شدهٔ OpenVPN انجام نشد.")); }
    finally { storageLocked.current=false;if(live.current)setStorageBusy(false); }
  };
  const choose = async () => {
    if (locked || storageLocked.current || importing.current || !filePicker) return;
    importing.current = true; setPickBusy(true); setError(''); setStorageMessage(''); Keyboard.dismiss();
    try {
      const loaded = await filePicker.pickConfig();
      if (loaded !== null && live.current) {
        if (id==='openvpn' && openVpnStorage?.prepareProfile) {
          const parsed=await openVpnStorage.prepareProfile(loaded);
          if (!live.current) return;
          setValues(v=>({...v,config:parsed.config,username:parsed.username,password:parsed.password}));
          setShowConfig(false);
        } else {
          setValues(v=>({...v,config:loaded,password:id==='openvpn' ? '' : v.password,username:id==='openvpn'?'':v.username}));
          if(id==='openvpn')setShowConfig(false);
        }
      }
    } catch (issue) { if(live.current) setError(t((issue as {code?:string})?.code==='E_OVPN_PROFILE' ? "فایل OpenVPN معتبر نیست یا پشتیبانی نمی‌شود." : "فایل خوانده نشد یا بیش از حد بزرگه.")); }
    finally { importing.current=false;if(live.current)setPickBusy(false); }
  };
  const submit = async () => {
    if (locked || storageLocked.current || importing.current) return;
    let args = extraProfileArgs(id,values);
    if (!args) { setError(id==='ssh' ? t("آدرس، اثرانگشت SHA256، آدرس تونل و اطلاعات ورود رو بررسی کن.") : t("فیلدهای لازم رو کامل کن.")); return; }
    Keyboard.dismiss(); setError('');
    if(id==='openvpn') {
      storageLocked.current=true;setStorageBusy(true);
      try { args=await prepareOpenVpnArgs(args); if(!live.current)return; }
      catch { if(live.current)setError(t("فایل OpenVPN معتبر نیست یا پشتیبانی نمی‌شود."));return; }
      finally { storageLocked.current=false;if(live.current)setStorageBusy(false); }
    }
    if (id==='openvpn' && rememberOnConnect && openVpnStorage?.saveProfile) {
      storageLocked.current=true;setStorageBusy(true);setStorageMessage('');
      try {
        const current=await openVpnStorage.saveProfile(args[0],args[1],args[2]);
        if (!live.current) return;
        setSaved(current);setHasSavedSlot(true);setRememberOnConnect(false);onSavedChanged?.();
        setValues(v=>({...v,config:current.config,username:current.username,password:''}));
        setStorageMessage(t("پروفایل OpenVPN روی این گوشی ذخیره شد."));
      } catch (issue) {
        if (live.current) {
          const code=(issue as {code?:string})?.code;
          setError(t(code==='E_OVPN_CREDENTIALS' ? "نام کاربری و گذرواژهٔ این پروفایل را وارد کن."
            : code==='E_OVPN_PROFILE' ? "فایل OpenVPN معتبر نیست یا پشتیبانی نمی‌شود."
            : "پروفایل OpenVPN ذخیره نشد."));
        }
        return;
      } finally { storageLocked.current=false;if(live.current)setStorageBusy(false); }
    }
    try { await onConnect(matchingSecret ? [...args,'use-openvpn-saved'] : args); }
    finally { if (live.current) setValues(v=>({...v,password:'',psk:'',privateKey:'',config:id==='openvpn' ? args[0] : '',username:id==='openvpn'?args[1]:v.username})); }
  };
  const note = {color:palette.muted,lineHeight:22,textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  const field = (key:keyof ExtraInputs,label:string,opts:{secret?:boolean;multiple?:boolean;max?:number;number?:boolean}={}) => <View style={styles.group}>
    <Text style={note}>{label}</Text>
    <TextInput value={values[key]} onChangeText={value=>{
      if (storageLocked.current || importing.current) return;
      setValues(v=>({...v,[key]:value,...(id==='l2tp'&&key==='host'&&v[key]!==value?{username:'',password:'',psk:''}:{}),...(id==='openvpn' && (key==='config'||key==='username') && v[key]!==value ? {password:'',...(key==='config'?{username:''}:{})} : {})}));
      setError('');setStorageMessage('');
    }}
      accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} importantForAutofill="no"
      textContentType="none" secureTextEntry={!!opts.secret} editable={!locked} spellCheck={false}
      onFocus={()=>setFocusedKey(key)} onBlur={()=>setFocusedKey(c=>c===key?null:c)}
      keyboardType={opts.number?'number-pad':'default'} multiline={!!opts.multiple} maxLength={opts.max??1024}
      style={[styles.field,{color:palette.ink,backgroundColor:palette.field,borderColor:focusedKey===key?palette.accent:palette.line,
        borderWidth:focusedKey===key?1.5:1,borderRadius:palette.controlRadius},opts.multiple&&styles.multiline,(['host','config','sshPort','hostKey','localCidr','localIpv6Cidr','dns','remoteTun','privateKey'] as Array<keyof ExtraInputs>).includes(key)&&styles.technicalInput,id==='openvpn'&&key==='config'&&styles.technicalConfig]}/>
  </View>;
  const button = (label:string,action:()=>void,primary=false,danger=false) => <Pressable accessibilityRole="button"
    accessibilityState={{disabled:locked}} disabled={locked} onPress={action}
    style={({pressed})=>[styles.action,{backgroundColor:primary?palette.accent:danger?palette.dangerSoft:palette.panelAlt,
      borderColor:primary?palette.accent:danger?palette.danger:palette.line,
      borderRadius:palette.controlRadius},pressed&&!locked&&styles.pressed,locked&&{opacity:0.6}]}>
    <Text style={{color:primary?palette.actionInk:danger?palette.danger:palette.ink,fontWeight:'600',textAlign:'center'}}>{label}</Text>
  </Pressable>;
  const conf = id==='amneziawg'||id==='openvpn';
  return <View style={styles.group}>
    {(id!=='openvpn' || !values.config) && <Text style={note}>{brief[id]}</Text>}
    {id==='l2tp'&&<Text style={[note,{color:palette.muted}]}>{t("موتور L2TP/IPsec آزمایشی است. اتصال به همهٔ سرورها هنوز تأیید نشده.")}</Text>}
    {conf ? <>
      {filePicker && button(pickBusy?t("در حال خواندن فایل…"):t("وارد کردن فایل کانفیگ"),()=>void choose())}
      {id==='openvpn' ? <>
        {!!values.config && <Text style={note}>{t("کانفیگ OpenVPN آماده است")}</Text>}
        {button(t(showConfig?"پنهان کردن متن کانفیگ":"ویرایش متن کانفیگ"),()=>setShowConfig(v=>!v))}
        {showConfig && field('config',t("متن کانفیگ"),{multiple:true,max:131072})}
      </> : field('config',t("متن کانفیگ"),{multiple:true,max:262144})}
    </> : field('host',id==='sstp'?t("آدرس HTTPS سرور SSTP"):t("نشانی سرور"))}
    {id!=='amneziawg' && field('username',id==='openvpn'?t("نام کاربری (در صورت نیاز)"):t("نام کاربری"),{max:256})}
    {id==='l2tp'&&field('psk',t("کلید اشتراکی IPsec (PSK)"),{secret:true,max:1024})}
    {id==='ssh' ? <>
      {field('sshPort',t("پورت SSH (پیش‌فرض ۲۲)"),{number:true,max:5})}
      {field('hostKey',t("اثرانگشت SHA256 کلید سرور از منبع معتبر"),{max:52})}
      {field('localCidr',t("آدرس IPv4 و پیشوند رابط محلی تونل (CIDR)"),{max:22})}
      {field('localIpv6Cidr',t("آدرس IPv6 و پیشوند رابط تونل (اختیاری)"),{max:50})}
      {field('dns',t("DNS تونل؛ با ویرگول جدا کن (اختیاری)"),{max:180})}
      {field('remoteTun',t("شمارهٔ TUN سرور (اختیاری)"),{number:true,max:5})}
      {button(values.auth==='password'?t("ورود با گذرواژه · تغییر به کلید"):t("ورود با کلید · تغییر به گذرواژه"),
        ()=>setValues(v=>({...v,auth:v.auth==='password'?'key':'password',password:'',privateKey:''})))}
      {values.auth==='password'?field('password',t("گذرواژه"),{secret:true}):field('privateKey',t("کلید خصوصی SSH"),{multiple:true,max:16384})}
    </> : id!=='amneziawg' && field('password',id==='openvpn'?t("گذرواژه (در صورت نیاز)"):t("گذرواژه"),{secret:true})}
    {id==='openvpn' && !!openVpnStorage?.saveProfile && <>
      {matchingSecret && <Text style={note}>{t("گذرواژهٔ ذخیره‌شده استفاده می‌شود. برای تغییر، گذرواژهٔ جدید را وارد کن.")}</Text>}
      <Text style={note}>{t("پروفایل و اطلاعات ورود روی همین گوشی رمزگذاری می‌شوند.")}</Text>
      <Pressable accessibilityRole="checkbox" accessibilityLabel={t("ذخیرهٔ پروفایل و گذرواژه برای اتصال بعدی")}
        accessibilityState={{checked:rememberOnConnect,disabled:locked}} disabled={locked}
        style={({pressed})=>[styles.remember,{borderColor:rememberOnConnect?palette.accent:palette.line,
          backgroundColor:rememberOnConnect?palette.accentSoft:palette.panelAlt,
          borderRadius:palette.controlRadius,flexDirection:rtl?'row-reverse':'row'},pressed&&!locked&&styles.pressed]}
        onPress={()=>setRememberOnConnect(v=>!v)}>
        <View importantForAccessibility="no" style={[styles.checkbox,{borderColor:rememberOnConnect?palette.accent:palette.muted,backgroundColor:rememberOnConnect?palette.accent:'transparent'}]}>
          {rememberOnConnect&&<Svg width={12} height={12} viewBox="0 0 16 16" accessible={false}>
            <Path d="M3.2 8.4 6.5 11.7 12.8 4.8" fill="none" stroke={palette.actionInk} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"/>
          </Svg>}
        </View>
        <Text style={[note,{color:palette.ink,flex:1}]}>{t("ذخیرهٔ پروفایل و گذرواژه برای اتصال بعدی")}</Text>
      </Pressable>
      {button(hasSavedSlot ? t("به‌روزرسانی پروفایل ذخیره‌شده") : t("ذخیرهٔ پروفایل OpenVPN"),()=>void save())}
      {hasSavedSlot && button(t("حذف پروفایل ذخیره‌شدهٔ OpenVPN"),()=>void forget(),false,true)}
      {!!storageMessage && <Text accessibilityLiveRegion="polite" style={note}>{storageMessage}</Text>}
    </>}
    {!!error && <View style={[styles.errorBanner,{backgroundColor:palette.dangerSoft,borderColor:palette.danger,borderRadius:palette.controlRadius}]}>
      <Text accessibilityLiveRegion="polite" style={[note,{color:palette.danger}]}>{error}</Text>
    </View>}
    {button(busy?t("در حال شروع…"):t("اتصال"),()=>void submit(),true)}
  </View>;
}
const styles = StyleSheet.create({
  group:{gap:10}, field:{minHeight:48,padding:12,borderWidth:1,textAlign:'left'},
  multiline:{minHeight:140,textAlignVertical:'top'},
  technicalInput:{fontFamily:'monospace',writingDirection:'ltr',textAlign:'left'},
  technicalConfig:{height:150,maxHeight:150},
  remember:{direction:'ltr',minHeight:48,gap:12,alignItems:'center',paddingHorizontal:12,paddingVertical:8,borderWidth:1},
  checkbox:{width:20,height:20,borderRadius:6,borderWidth:1.5,alignItems:'center',justifyContent:'center',flexShrink:0},
  action:{minHeight:48,borderWidth:1,padding:12,alignItems:'center',justifyContent:'center'},
  errorBanner:{borderWidth:1,paddingHorizontal:12,paddingVertical:10},
  pressed:{opacity:.78},
});
