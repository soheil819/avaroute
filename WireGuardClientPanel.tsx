import {isRtlLanguage, type AppLanguage} from './AppLanguage';
import {componentText, componentLocale, type ComponentLabel} from './ComponentTranslations';
import React,{useEffect,useRef,useState} from 'react';
import {Alert, AppState, Keyboard, NativeModules, Pressable, StyleSheet, View} from 'react-native';
import {Text,TextInput} from './AvaText';
import type {ActiveLayoutPalette} from './AvaTheme';

type SessionProfile={id:string;label:string;config:string};
type LinkedProfile={id:string;label:string};
type Draft={id:string|null;label:string;config:string;fileToken?:string;linkedOnly?:boolean};
type Metrics={latestHandshakeMs:number;rxBytes:number;txBytes:number};
type Props={
  palette:ActiveLayoutPalette; available:boolean; busy:boolean; phase:string;
  onConnect:(config:string,profileId?:string)=>void|Promise<void>;
  onDisconnect:()=>void|Promise<void>;
  statusOnly?:boolean;
  language?:AppLanguage;
};
type WireGuardNative={
  validateConfig(config:string):Promise<boolean>;
  importConfig():Promise<{config:string;token:string}|null>;
  listLinked():Promise<LinkedProfile[]>;
  saveLinked(token:string,label:string):Promise<LinkedProfile|null>;
  readLinked(id:string):Promise<string>;
  renameLinked(id:string,label:string):Promise<LinkedProfile>;
  deleteLinked(id:string):Promise<boolean>;
  metrics():Promise<Metrics|null>;
};
const wg=NativeModules.AvaWireGuard as WireGuardNative|undefined;
const qr=NativeModules.AvaAndroidQr as {scan?:()=>Promise<string|null>;scanImage?:()=>Promise<string|null>}|undefined;
const empty=():Draft=>({id:null,label:'',config:''});
// A session cache only: no AsyncStorage, clipboard writes, config exports, or native persistence.
let cache:SessionProfile[]=[];
let nextId=0;
let activeProfileId:string|null=null;

export async function readQuickWireGuardProfile(id:string):Promise<string|null>{
  const inMemory=cache.find(item=>item.id===id);
  if(inMemory) return inMemory.config;
  if(!/^[a-f0-9-]{36}$/.test(id)) return null;
  try {return await wg?.readLinked(id)??null;} catch {return null;}
}

const formatBytes=(value:number,language:AppLanguage)=>{
  const t = (fa:ComponentLabel) => componentText(language,fa);
  if (!Number.isFinite(value)||value<0) return '—';
  const unit=Math.min(3,Math.floor(Math.log(Math.max(1,value))/Math.log(1024)));
  return (value/1024**unit).toLocaleString(componentLocale(language),{maximumFractionDigits:unit?1:0})+' '+[t("بایت"),t("کیلوبایت"),t("مگابایت"),t("گیگابایت")][unit];
};

export default function WireGuardClientPanel({palette,available,busy,phase,onConnect,onDisconnect,statusOnly=false,language='fa'}:Props){
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);

  const [profiles,setProfiles]=useState<SessionProfile[]>(cache);
  const [linked,setLinked]=useState<LinkedProfile[]>([]);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [active,setActive]=useState<string|null>(activeProfileId);
  const [metrics,setMetrics]=useState<Metrics|null>(null);
  const [working,setWorking]=useState(false);
  const [message,setMessage]=useState('');
  const [focusedField,setFocusedField]=useState<'label'|'config'|null>(null);
  const lock=useRef(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    let current=true;
    if(wg?.listLinked) void wg.listLinked().then(rows=>{if(current)setLinked(rows);})
      .catch(()=>{if(current)setMessage(t("خواندن فهرست فایل‌های پیوندخورده انجام نشد."));});
    return()=>{current=false;};
  },[language]);
  const live=phase==='connected'||phase==='connecting';
  useEffect(()=>{
    if(!live||!wg?.metrics){setMetrics(null);return;}
    let current=true, fetching=false;
    const poll=async()=>{
      if(fetching||AppState.currentState!=='active')return;
      fetching=true;
      try{
        const snapshot=await wg.metrics();
        if(current)setMetrics(prev=>prev&&snapshot&&prev.latestHandshakeMs===snapshot.latestHandshakeMs&&prev.rxBytes===snapshot.rxBytes&&prev.txBytes===snapshot.txBytes?prev:snapshot);
      }
      catch{if(current)setMetrics(null);}
      finally{fetching=false;}
    };
    void poll();
    const timer=setInterval(poll,2300);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void poll();});
    return()=>{current=false;clearInterval(timer);sub.remove();};
  },[live]);
  const change=(next:SessionProfile[])=>{ cache=next; setProfiles(next); };
  const editor=async(supply:()=>Promise<string|{config:string;token:string}|null>,errorText:string)=>{
    if(lock.current||busy||live)return;
    lock.current=true;setWorking(true);setMessage('');
    try{
      const data=await supply();
      if(data==null||!mounted.current)return;
      const config=(typeof data==='string'?data:data.config).replace(/^\uFEFF/,'').trim();
      if(!config||config.length>262144)throw new Error('size');
      if(!await wg?.validateConfig(config))throw new Error('invalid');
      if(mounted.current)setDraft({...empty(),config,fileToken:typeof data==='object'?data.token:undefined});
    }catch{if(mounted.current)setMessage(errorText);}
    finally{lock.current=false;if(mounted.current)setWorking(false);}
  };
  const save=async(connect:boolean)=>{
    if(!draft||!wg||lock.current||busy||live)return;
    lock.current=true;setWorking(true);setMessage('');
    const label=draft.label.trim()||'WireGuard '+(profiles.length+linked.length+1);
    try{
      if(draft.linkedOnly&&draft.id){
        const renamed=await wg.renameLinked(draft.id,label);
        if(mounted.current){setLinked(rows=>rows.map(row=>row.id===renamed.id?renamed:row));setDraft(null);}
        return;
      }
      const config=draft.config.replace(/^\uFEFF/,'').trim();
      await wg.validateConfig(config);
      if(!mounted.current)return;
      let savedLink:LinkedProfile|null=null;
      if(draft.fileToken){
        try{savedLink=await wg.saveLinked(draft.fileToken,label);}catch{/* fallback is session-only */}
        if(!mounted.current)return;
        if(!savedLink)setMessage(t("دسترسی دائمی به فایل ممکن نبود؛ این پروفایل فقط برای این نشست است."));
      }
      const profile={id:savedLink?.id??draft.id??'session-'+(++nextId),label,config};
      if(savedLink)setLinked(rows=>[...rows.filter(row=>row.id!==savedLink.id),savedLink]);
      else {
        const next=draft.id===null?[...profiles,profile]:profiles.map(row=>row.id===draft.id?profile:row);
        change(next);
      }
      setDraft(null);Keyboard.dismiss();
      if(connect){activeProfileId=profile.id;setActive(profile.id);await onConnect(config,profile.id);}
    }catch{if(mounted.current)setMessage(draft.linkedOnly?t("تغییر نام فایل پیوندخورده انجام نشد."):t("کانفیگ WireGuard معتبر نیست؛ بخش‌های Interface و Peer را بررسی کن."));}
    finally{lock.current=false;if(mounted.current)setWorking(false);}
  };
  const connectExisting=async(item:SessionProfile|LinkedProfile)=>{
    if(lock.current||busy||live)return;
    lock.current=true;setWorking(true);setMessage('');
    try{
      const config='config' in item?item.config:await wg!.readLinked(item.id);
      if(!mounted.current)return;
      activeProfileId=item.id;setActive(item.id);await onConnect(config,item.id);
    }catch{if(mounted.current)setMessage(t("این فایل دیگر در دسترس نیست یا محتوای آن معتبر نیست؛ دوباره واردش کن."));}
    finally{lock.current=false;if(mounted.current)setWorking(false);}
  };
  const remove=(id:string,isLinked:boolean)=>Alert.alert(t("حذف پروفایل؟"),isLinked?t("پیوند از برنامه حذف می‌شود، نه فایل اصلی."):t("پروفایل موقت از فهرست پاک می‌شود."),[
    {text:t("انصراف"),style:'cancel'},
    {text:t("حذف"),style:'destructive',onPress:()=>{void(async()=>{
      if(lock.current)return;
      lock.current=true;setWorking(true);setMessage('');
      try{
        if(isLinked){await wg!.deleteLinked(id);if(mounted.current)setLinked(rows=>rows.filter(row=>row.id!==id));}
        else change(cache.filter(row=>row.id!==id));
        if(activeProfileId===id){activeProfileId=null;if(mounted.current)setActive(null);}
      }catch{if(mounted.current)setMessage(t("حذف پیوند فایل انجام نشد."));}
      finally{lock.current=false;if(mounted.current)setWorking(false);}
    })();}},
  ]);
  const align=rtl?'right' as const:'left' as const;
  const dir=rtl?'rtl' as const:'ltr' as const;
  const rowDir=rtl?'row-reverse' as const:'row' as const;
  const button=(label:string,action:()=>void,disabled=false,primary=false,danger=false)=>
    <Pressable key={label} accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={action}
      style={({pressed})=>[wgStyles.btn,{borderRadius:palette.controlRadius,borderColor:primary?palette.accent:danger?palette.danger:palette.line,
        backgroundColor:primary?palette.accent:danger?palette.dangerSoft:palette.panelAlt},pressed&&!disabled&&wgStyles.pressed,disabled&&{opacity:.55}]}>
      <Text style={[wgStyles.btnText,{color:primary?palette.actionInk:danger?palette.danger:palette.ink,fontWeight:'600'}]}>{label}</Text>
    </Pressable>;
  const locked=working||busy;
  return <View style={wgStyles.wrap}>
    {!statusOnly&&<Text style={[wgStyles.title,{color:palette.ink,textAlign:align,writingDirection:dir}]}>{t("پروفایل‌های WireGuard")}</Text>}
    {!statusOnly&&<Text style={[wgStyles.note,{color:palette.muted,textAlign:align,writingDirection:dir}]}>{t("پیوند فایل باقی می‌مونه؛ متن و QR موقتی‌ان. کلید خصوصی ذخیره نمی‌شه.")}</Text>}
    {!!message&&<View style={[wgStyles.errorBox,{backgroundColor:palette.dangerSoft,borderColor:palette.danger,borderRadius:palette.controlRadius}]}>
      <Text accessibilityLiveRegion="polite" style={[wgStyles.error,{color:palette.danger,textAlign:align,writingDirection:dir}]}>{message}</Text>
    </View>}
    {live&&<View style={[wgStyles.card,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
      <Text style={[wgStyles.heading,{color:palette.ink,textAlign:align}]}>{[...profiles,...linked].find(p=>p.id===active)?.label??'WireGuard'}</Text>
      <Text accessibilityLiveRegion="polite" style={[wgStyles.statusText,{color:phase==='connected'?palette.success:palette.accent,textAlign:align,writingDirection:dir}]}>{phase==='connected'?t("دست‌دهی تأیید شد"):t("در انتظار اولین دست‌دهی…")}</Text>
      <View style={[wgStyles.metricsRow,{flexDirection:rowDir}]}>
        <View style={[wgStyles.metricCell,{backgroundColor:palette.panelAlt,borderColor:palette.line,borderRadius:palette.controlRadius}]}>
          <Text style={[wgStyles.metricLabel,{color:palette.muted,textAlign:align}]}>{t("دریافت:")}</Text>
          <Text style={[wgStyles.metricValue,{color:palette.ink,textAlign:align}]}>{metrics?formatBytes(metrics.rxBytes,language):'—'}</Text>
        </View>
        <View style={[wgStyles.metricCell,{backgroundColor:palette.panelAlt,borderColor:palette.line,borderRadius:palette.controlRadius}]}>
          <Text style={[wgStyles.metricLabel,{color:palette.muted,textAlign:align}]}>{t("ارسال:")}</Text>
          <Text style={[wgStyles.metricValue,{color:palette.ink,textAlign:align}]}>{metrics?formatBytes(metrics.txBytes,language):'—'}</Text>
        </View>
      </View>
      <Text style={[wgStyles.note,{color:palette.muted,textAlign:align,writingDirection:dir}]}>{t("آخرین دست‌دهی:")} {metrics?.latestHandshakeMs?new Date(metrics.latestHandshakeMs).toLocaleString(componentLocale(language)):t("هنوز تأیید نشده")}</Text>
      {!statusOnly&&button(t("قطع WireGuard"),()=>{void onDisconnect();},locked)}
    </View>}
    {!statusOnly&&!live&&<View style={[wgStyles.row,{flexDirection:rowDir}]}>
      {button(t("پروفایل جدید"),()=>{setDraft(empty());setMessage('');},!available||locked)}
      {button(t("وارد کردن فایل"),()=>void editor(()=>wg!.importConfig(),t("فایل انتخاب‌شده خوانده نشد یا کانفیگ WireGuard نیست.")),!available||locked||!wg?.importConfig)}
      {!!qr?.scan&&button(t("اسکن QR"),()=>void editor(()=>qr.scan!(),t("کد QR خوانده نشد یا کانفیگ WireGuard نیست.")),!available||locked)}
    </View>}
    {!statusOnly&&!live&&draft&&<View style={[wgStyles.card,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
      <Text style={[wgStyles.heading,{color:palette.ink,textAlign:align,writingDirection:dir}]}>{draft.id===null?t("کانفیگ جدید"):t("ویرایش کانفیگ")}</Text>
      <TextInput value={draft.label} maxLength={70} onChangeText={label=>setDraft({...draft,label})} onFocus={()=>setFocusedField('label')} onBlur={()=>setFocusedField(f=>f==='label'?null:f)} accessibilityLabel={t("نام پروفایل")} placeholder={t("نام پروفایل")} placeholderTextColor={palette.muted} style={[wgStyles.field,{borderColor:focusedField==='label'?palette.accent:palette.line,borderWidth:focusedField==='label'?1.5:1,borderRadius:palette.controlRadius,color:palette.ink,backgroundColor:palette.field,textAlign:align,writingDirection:dir}]} />
      {!draft.linkedOnly&&<TextInput value={draft.config} onChangeText={config=>setDraft({...draft,config,fileToken:undefined})} onFocus={()=>setFocusedField('config')} onBlur={()=>setFocusedField(f=>f==='config'?null:f)} maxLength={262144} accessibilityLabel={t("متن کانفیگ WireGuard")} placeholder="[Interface]" placeholderTextColor={palette.muted} style={[wgStyles.field,wgStyles.config,{borderColor:focusedField==='config'?palette.accent:palette.line,borderWidth:focusedField==='config'?1.5:1,borderRadius:palette.controlRadius,color:palette.ink,backgroundColor:palette.field}]} multiline autoCorrect={false} autoComplete="off" autoCapitalize="none" spellCheck={false} importantForAutofill="no" />}
      <View style={[wgStyles.row,{flexDirection:rowDir}]}>
        {!draft.linkedOnly&&button(draft.fileToken?t("پیوند و اتصال"):t("افزودن و اتصال"),()=>void save(true),locked||!draft.config.trim(),true)}
        {button(draft.linkedOnly?t("تغییر نام"):draft.fileToken?t("پیوند فایل"):t("تأیید پروفایل"),()=>void save(false),locked||(!draft.linkedOnly&&!draft.config.trim()))}
        {button(t("انصراف"),()=>{setDraft(null);setMessage('');},locked)}
      </View>
    </View>}
    {!statusOnly&&!profiles.length&&!linked.length&&!draft&&!live&&<Text style={[wgStyles.note,{color:palette.muted,textAlign:align,writingDirection:dir}]}>{t("برای شروع فایل .conf وارد کن، QR بخوان یا متن کانفیگ را در پروفایل جدید بچسبان.")}</Text>}
    {!statusOnly&&[...linked,...profiles].map(item=>{
      const isLinked=!( 'config' in item );
      return <View key={item.id} style={[wgStyles.card,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
        <Text style={[wgStyles.heading,{color:palette.ink,textAlign:align}]}>{item.label}</Text>
        <Text style={[wgStyles.note,{color:palette.muted,textAlign:align,writingDirection:dir}]}>{isLinked?t("فایل پیوندخورده"):t("موقت")}</Text>
        <View style={[wgStyles.row,{flexDirection:rowDir}]}>
          {button(t("اتصال"),()=>void connectExisting(item),!available||locked||live,true)}
          {button(isLinked?t("تغییر نام"):t("ویرایش"),()=>{setMessage('');setDraft('config' in item&&typeof item.config==='string'?{...item,config:item.config}:{...item,config:'',linkedOnly:true});},locked||live)}
          {button(t("حذف"),()=>remove(item.id,isLinked),locked||live,false,true)}
        </View>
      </View>;
    })}
  </View>;
}

const wgStyles=StyleSheet.create({
  title:{fontSize:18,lineHeight:26,fontWeight:'600'},
  note:{fontSize:13.5,lineHeight:21},
  card:{borderWidth:1,padding:16,gap:12},
  heading:{fontSize:15.5,lineHeight:22,fontWeight:'600'},
  statusText:{fontSize:14,lineHeight:20,fontWeight:'600'},
  metricsRow:{direction:'ltr',gap:8},
  metricCell:{flex:1,minWidth:0,paddingHorizontal:12,paddingVertical:10,borderWidth:StyleSheet.hairlineWidth,gap:4},
  metricLabel:{fontSize:12,lineHeight:17},
  metricValue:{fontSize:15,lineHeight:21,fontWeight:'600',fontVariant:['tabular-nums']},
  errorBox:{paddingHorizontal:12,paddingVertical:10,borderWidth:1},
  error:{fontSize:13.5,lineHeight:20},
  row:{direction:'ltr',flexWrap:'wrap',gap:8},
  wrap:{gap:12},
  btn:{paddingHorizontal:14,paddingVertical:8,minHeight:44,justifyContent:'center',borderWidth:1},
  pressed:{opacity:.78},
  btnText:{textAlign:'center'},
  field:{minHeight:48,padding:12,borderWidth:1},
  config:{minHeight:160,textAlign:'left',textAlignVertical:'top',writingDirection:'ltr',fontFamily:'monospace'},
});
