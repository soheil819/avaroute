import {isRtlLanguage, ui, type AppLanguage} from './AppLanguage';
import {componentText, componentLocale, type ComponentLabel} from './ComponentTranslations';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, NativeModules, Pressable, StyleSheet, Switch, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {ControlLabel, Text, TextInput} from './AvaText';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLayoutTokens, type ColorScheme, type LayoutTheme } from './AvaTheme';

type AppChoice = {id: string; name: string};
const pageSize = 40;
const appBridge = NativeModules.AvaXray as {listApps(): Promise<AppChoice[]>; appIcons(ids: string[]): Promise<Record<string, string>>; saveAppTraffic?(mode:AppMode,packages:string[]):Promise<boolean>} | undefined;
type AppMode = 'all' | 'include' | 'exclude';
type AppTrafficPrefs = {appMode:AppMode;packages:Record<AppMode,string[]>};
type LocalProxyPrefs = {enabled:boolean;socks:number;http:number;lan:boolean};
const localProxyKey='avatun.xrayLocalProxy.v1';
const appTrafficKey='avatun.appTraffic.v1';
const initialLocalProxy:LocalProxyPrefs={enabled:false,socks:10808,http:10809,lan:false};
const initialAppTraffic:AppTrafficPrefs={appMode:'all',packages:{all:[],include:[],exclude:[]}};
const localProxyNative=NativeModules.AvaLocalProxy as undefined|{
  savePrefs(enabled:boolean,socks:number,http:number,lan:boolean):Promise<boolean>;
  start(socks:number,http:number):Promise<boolean>;
  stop():Promise<boolean>;
};
const validPorts=(v:LocalProxyPrefs)=>typeof v.enabled==='boolean'&&typeof v.lan==='boolean'&&(!v.lan||v.enabled)&&Number.isInteger(v.socks)&&Number.isInteger(v.http)&&
  v.socks>=1024&&v.socks<=65535&&v.http>=1024&&v.http<=65535&&v.socks!==v.http;
function parseAppTrafficPrefs(raw:string):AppTrafficPrefs|null{
  try{
    const value=JSON.parse(raw) as Partial<AppTrafficPrefs>;
    if(!value||!['all','include','exclude'].includes(value.appMode||''))return null;
    const packages=value.packages as Partial<Record<AppMode,string[]>>|undefined;
    const parsed:AppTrafficPrefs={appMode:value.appMode as AppMode,packages:{all:[],include:[],exclude:[]}};
    for(const mode of ['all','include','exclude'] as const){
      const items=packages?.[mode];
      if(items!==undefined&&(!Array.isArray(items)||!items.every(item=>typeof item==='string'&&item.length<=160)))return null;
      parsed.packages[mode]=[...new Set(items??[])];
    }
    return parsed;
  }catch{return null;}
}

function useNewXraySettings() {
  const [localProxy,updateLocalProxy]=useState(initialLocalProxy);
  const proxyEdited=useRef(false);
  useEffect(()=>{
    let mounted=true;
    void AsyncStorage.getItem(localProxyKey).then(raw=>{
      if(!raw||!mounted||proxyEdited.current)return;
      const stored=JSON.parse(raw) as Partial<LocalProxyPrefs>;
      // Existing settings never opt in to LAN access implicitly.
      const parsed={...stored,lan:stored?.enabled===true&&stored?.lan===true} as LocalProxyPrefs;
      if(parsed&&validPorts(parsed)){
        updateLocalProxy(parsed);
        void localProxyNative?.savePrefs(parsed.enabled,parsed.socks,parsed.http,parsed.lan).catch(()=>undefined);
      }
    }).catch(()=>undefined);
    return()=>{mounted=false;};
  },[]);
  const setLocalProxy=async(next:LocalProxyPrefs)=>{
    if(!validPorts(next))throw new Error('Invalid local proxy ports');
    proxyEdited.current=true;
    await localProxyNative?.savePrefs(next.enabled,next.socks,next.http,next.lan);
    // Native authority comes first; rejected settings do not implicitly enable LAN.
    await AsyncStorage.setItem(localProxyKey,JSON.stringify(next));
    updateLocalProxy(next);
  };
  const [mtu, setMtu] = useState('1400');
  const [dns, setDns] = useState('1.1.1.1');
  const [ipv6, setIpv6] = useState(true);
  const [probeUrl, setProbeUrl] = useState('https://www.gstatic.com/generate_204');
  const [probeTimeout, setProbeTimeout] = useState('7');
  const [probeMethod, setProbeMethod] = useState<'GET' | 'HEAD'>('GET');
  const [probeMode, setProbeMode] = useState<'keepalive' | 'double' | 'single'>('keepalive');
  const [appTraffic,setAppTraffic]=useState(initialAppTraffic);
  const [appTrafficReady,setAppTrafficReady]=useState(false);
  const appTrafficRef=useRef(initialAppTraffic);
  const appTrafficTouched=useRef(false);
  const appTrafficReadyRef=useRef(false);
  const appTrafficWrites=useRef<Promise<void>>(Promise.resolve());
  const persistAppTraffic=(value:AppTrafficPrefs)=>{
    const write=appTrafficWrites.current.catch(()=>undefined).then(async()=>{
      await AsyncStorage.setItem(appTrafficKey,JSON.stringify(value));
      if(appBridge?.saveAppTraffic)await appBridge.saveAppTraffic(value.appMode,value.packages[value.appMode]);
    });
    appTrafficWrites.current=write;
    void write.catch(()=>undefined);
  };
  const appMode=appTraffic.appMode;
  const packages=appTraffic.packages;
  useEffect(()=>{
    let active=true;
    void AsyncStorage.getItem(appTrafficKey).then(raw=>{
      if(!active||!raw||appTrafficTouched.current)return;
      const stored=parseAppTrafficPrefs(raw);
      if(stored){appTrafficRef.current=stored;setAppTraffic(stored);}
    }).catch(()=>undefined).finally(()=>{
      if(!active)return;
      appTrafficReadyRef.current=true;
      setAppTrafficReady(true);
      persistAppTraffic(appTrafficRef.current);
    });
    return()=>{active=false;};
  },[]);
  const updateAppTraffic=(next:AppTrafficPrefs)=>{
    appTrafficTouched.current=true;
    appTrafficRef.current=next;
    setAppTraffic(next);
    if(appTrafficReadyRef.current)persistAppTraffic(next);
  };
  const setAppMode=(mode:AppMode)=>updateAppTraffic({...appTrafficRef.current,appMode:mode});
  const setPackages:React.Dispatch<React.SetStateAction<Record<AppMode,string[]>>>=action=>{
    const current=appTrafficRef.current.packages;
    const next=typeof action==='function'?action(current):action;
    updateAppTraffic({...appTrafficRef.current,packages:next});
  };
  const [routeDirect, setRouteDirect] = useState('');
  const [routeProxy, setRouteProxy] = useState('');
  const [routeBlocked, setRouteBlocked] = useState('');
  const [routeOrder, setRouteOrder] = useState<'block-first' | 'proxy-first'>('block-first');
  const [domainStrategy, setDomainStrategy] = useState<'AsIs' | 'IPIfNonMatch' | 'IPOnDemand'>('AsIs');
  const options = () => {
    if(!appTrafficReadyRef.current)return null;
    const m = Number(mtu), timeout = Number(probeTimeout);
    if (!Number.isInteger(m) || m < 1280 || m > 1500 || !Number.isInteger(timeout) || timeout < 5 || timeout > 15) return null;
    return JSON.stringify({mtu: m, dns, ipv6, appMode, packages: packages[appMode], probeUrl, probeTimeout: timeout, probeMethod, probeMode, localProxy: localProxy.enabled ? {socks:localProxy.socks,http:localProxy.http} : null, routeOrder, domainStrategy, route_direct: routeDirect, route_proxy: routeProxy, route_blocked: routeBlocked});
  };
  return {localProxy,setLocalProxy,mtu, setMtu, dns, setDns, ipv6, setIpv6, probeUrl, setProbeUrl, probeTimeout, setProbeTimeout, probeMethod, setProbeMethod, probeMode, setProbeMode, appMode, setAppMode, packages, setPackages, appTrafficReady, flushAppTraffic:()=>appTrafficWrites.current, routeDirect, setRouteDirect, routeProxy, setRouteProxy, routeBlocked, setRouteBlocked, routeOrder, setRouteOrder, domainStrategy, setDomainStrategy, options};
}

const Context = React.createContext<ReturnType<typeof useNewXraySettings> | null>(null);
export function XraySettingsProvider({children}: {children: React.ReactNode}) {
  const values = useNewXraySettings();
  return <Context.Provider value={values}>{children}</Context.Provider>;
}
export function useXraySettings() {
  const state = useContext(Context);
  if (!state) throw new Error('XraySettingsProvider required');
  return state;
}
export function XraySettingsPanel({layoutTheme, colorScheme, language='fa'}: {layoutTheme: LayoutTheme; colorScheme?: ColorScheme; language?:AppLanguage}) {
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);

  const {mtu, setMtu, dns, setDns, ipv6, setIpv6, probeUrl, setProbeUrl, probeTimeout, setProbeTimeout, probeMethod, setProbeMethod, probeMode, setProbeMode, routeDirect, setRouteDirect, routeProxy, setRouteProxy, routeBlocked, setRouteBlocked, routeOrder, setRouteOrder, domainStrategy, setDomainStrategy} = useXraySettings();
  const [routeOpen, setRouteOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);

  const p = getLayoutTokens(layoutTheme, colorScheme);
  const align = rtl ? 'right' as const : 'left' as const;
  const rowDir = rtl ? 'row-reverse' as const : 'row' as const;
  const control = (label: string, onPress: () => void) =>
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({pressed})=>[xrayStyles.engine,{borderColor:p.line,borderRadius:p.controlRadius,backgroundColor:pressed?p.raised:p.panelAlt}]}>
      <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[xrayStyles.engineLabel,{color:p.ink}]}>{label}</ControlLabel>
    </Pressable>;
  const field = (label: string, value: string, change: (v:string) => void, max: number, numeric=false, naturalDir=false) => <View style={{gap:4}}>
    <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{label}</Text>
    <TextInput style={[xrayStyles.input,{color:p.ink,backgroundColor:p.field,borderColor:focusedField===label?p.accent:p.line,borderWidth:focusedField===label?1.5:1,borderRadius:p.controlRadius},
      naturalDir?{textAlign:align,writingDirection:rtl?'rtl':'ltr',fontFamily:undefined}:null]}
      accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} importantForAutofill="no" value={value}
      onFocus={()=>setFocusedField(label)} onBlur={()=>setFocusedField(curr=>curr===label?null:curr)}
      keyboardType={numeric?'number-pad':'default'} onChangeText={value=>change(numeric?value.replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>='۰'?0x06f0:0x0660))):value)} maxLength={max} />
  </View>;
  return <View style={[xrayStyles.card,{backgroundColor:p.panel,borderRadius:p.surfaceRadius,borderColor:p.line}]}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={() => setOpen(v=>!v)}
      style={({pressed})=>[xrayStyles.disclosure,{flexDirection:rowDir,borderColor:p.line,borderRadius:p.controlRadius,backgroundColor:pressed?p.raised:p.panelAlt}]}>
      <Text style={[xrayStyles.cardTitle,{color:p.ink,textAlign:align,writingDirection:rtl?'rtl':'ltr',flex:1}]}>{t("تنظیمات Xray")}</Text>
      <Svg accessible={false} width={16} height={16} viewBox="0 0 24 24">
        <Path d={open?'m6 15 6-6 6 6':'m6 9 6 6 6-6'} fill="none" stroke={p.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/>
      </Svg>
    </Pressable>
    {open && <>
      <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{t("تنظیمات شبکه و مسیریابی از اتصال بعدی اعمال می‌شن.")}</Text>
      <Text accessibilityRole="header" style={[xrayStyles.sectionTitle,{color:p.ink,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{t("شبکه و تست اتصال")}</Text>
      {field(t("اندازهٔ MTU (۱۲۸۰ تا ۱۵۰۰)"), mtu, setMtu, 4, true)}
      {field(t("DNS تونل (IP؛ با ویرگول جدا کنید)"), dns, setDns, 180)}
      <Pressable accessibilityRole="switch" accessibilityState={{checked: ipv6}} onPress={() => setIpv6(!ipv6)}
        style={({pressed})=>[xrayStyles.toggleRow,{flexDirection:rowDir,borderColor:ipv6?p.accent:p.line,borderWidth:ipv6?1.5:1,borderRadius:p.controlRadius,backgroundColor:ipv6?p.accentSoft:pressed?p.raised:p.panelAlt}]}>
        <Text style={[xrayStyles.engineLabel,{color:p.ink,textAlign:align,writingDirection:rtl?'rtl':'ltr',flex:1}]}>{ipv6 ? t("IPv6: روشن") : t("IPv6: خاموش")}</Text>
        <Switch value={ipv6} onValueChange={setIpv6} accessibilityLabel={ipv6 ? t("IPv6: روشن") : t("IPv6: خاموش")}
          trackColor={{false:p.line,true:p.accentSoft}} thumbColor={ipv6?p.accent:p.muted}/>
      </Pressable>
      {field(t("آدرس تست تأخیر"), probeUrl, setProbeUrl, 1024)}
      {field(t("مهلت تست (۵ تا ۱۵ ثانیه)"), probeTimeout, setProbeTimeout, 2, true)}
      <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{t("نوع درخواست از داخل پروکسی")}</Text>
      <View accessibilityRole="radiogroup" style={[xrayStyles.engines,{flexDirection:rowDir}]}>{(['GET','HEAD'] as const).map(method => <Pressable key={method} accessibilityRole="radio" accessibilityState={{checked: probeMethod === method}} onPress={() => setProbeMethod(method)} style={({pressed})=>[xrayStyles.engine,{borderColor:probeMethod===method?p.accent:p.line,borderWidth:probeMethod===method?1.5:1,borderRadius:p.controlRadius,backgroundColor:probeMethod===method?p.accentSoft:pressed?p.raised:p.panelAlt}]}><ControlLabel numberOfLines={1} style={[xrayStyles.engineLabel,{color:probeMethod===method?p.accent:p.ink,fontWeight:probeMethod===method?'600':'500'}]}>{method}</ControlLabel></Pressable>)}</View>
      <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{t("حالت تست؛ از دو درخواست، نتیجهٔ سریع‌تر نمایش داده می‌شود.")}</Text>
      <View accessibilityRole="radiogroup" style={[xrayStyles.engines,{flexDirection:rowDir}]}>{([['keepalive','KeepAlive'],['double','Double'],['single',t("یک درخواست")]] as const).map(([m,label]) => <Pressable key={m} accessibilityRole="radio" accessibilityState={{checked: probeMode === m}} onPress={() => setProbeMode(m)} style={({pressed})=>[xrayStyles.engine,{borderColor:probeMode===m?p.accent:p.line,borderWidth:probeMode===m?1.5:1,borderRadius:p.controlRadius,backgroundColor:probeMode===m?p.accentSoft:pressed?p.raised:p.panelAlt}]}><ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[xrayStyles.engineLabel,{color:probeMode===m?p.accent:p.ink,fontWeight:probeMode===m?'600':'500'}]}>{label}</ControlLabel></Pressable>)}</View>
      {control(routeOpen ? t("بستن مسیریابی") : t("مسیریابی دامنه و IP"), () => setRouteOpen(!routeOpen))}
      {routeOpen && <>
        <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{t("دامنه یا IP/CIDR را با ویرگول جدا کنید. بدون قانون، مسیر پیش‌فرض پروکسی است. «مستقیم» ترافیک مقصدهای مشخص‌شده را از سرور پروکسی رد نمی‌کند.")}</Text>
        {field(t("دامنه/IP مسدود"), routeBlocked, setRouteBlocked, 2048)}
        {field(t("دامنه/IP مستقیم"), routeDirect, setRouteDirect, 2048)}
        {field(t("دامنه/IP پروکسی"), routeProxy, setRouteProxy, 2048)}
        {control(routeOrder === 'block-first' ? t("قانون مسدودسازی اول") : t("قانون پروکسی اول"), () => setRouteOrder(routeOrder === 'block-first' ? 'proxy-first' : 'block-first'))}
        <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{t("شیوهٔ تطبیق دامنه و IP")}</Text>
        <View accessibilityRole="radiogroup" style={[xrayStyles.engines,{flexDirection:rowDir}]}>{(['AsIs','IPIfNonMatch','IPOnDemand'] as const).map(strategy => <Pressable key={strategy} accessibilityRole="radio" accessibilityState={{checked: domainStrategy === strategy}} onPress={() => setDomainStrategy(strategy)} style={({pressed})=>[xrayStyles.engine,{borderColor:domainStrategy===strategy?p.accent:p.line,borderWidth:domainStrategy===strategy?1.5:1,borderRadius:p.controlRadius,backgroundColor:domainStrategy===strategy?p.accentSoft:pressed?p.raised:p.panelAlt}]}><ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[xrayStyles.engineLabel,{color:domainStrategy===strategy?p.accent:p.ink,fontWeight:domainStrategy===strategy?'600':'500'}]}>{strategy}</ControlLabel></Pressable>)}</View>
      </>}
    </>}
  </View>;
}


export function XrayAppTrafficPanel({layoutTheme, colorScheme, language='fa'}: {layoutTheme: LayoutTheme; colorScheme?: ColorScheme; language?:AppLanguage}) {
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);
  const {appMode,setAppMode,packages,setPackages,appTrafficReady}=useXraySettings();
  const [apps,setApps]=useState<AppChoice[]>([]);
  const [loadingApps,setLoadingApps]=useState(false);
  const [appFilter,setAppFilter]=useState('');
  const [searchFocused,setSearchFocused]=useState(false);
  const [page,setPage]=useState(0);
  const [appIcons,setAppIcons]=useState<Record<string,string>>({});
  const appIconsRef=useRef<Record<string,string>>({});
  appIconsRef.current=appIcons;
  const [error,setError]=useState('');
  const attemptedLoad=useRef(false);
  const p=getLayoutTokens(layoutTheme,colorScheme);
  const align=rtl?'right' as const:'left' as const;
  const dir=rtl?'rtl' as const:'ltr' as const;
  const rowDir=rtl?'row-reverse' as const:'row' as const;
  const locale=componentLocale(language);
  const matching=useMemo(()=>{
    const query=appFilter.trim().toLowerCase();
    return apps.filter(a=>a.name.toLowerCase().includes(query)||a.id.toLowerCase().includes(query));
  },[apps,appFilter]);
  const totalPages=Math.max(1,Math.ceil(matching.length/pageSize));
  const visibleApps=useMemo(()=>matching.slice(page*pageSize,(page+1)*pageSize),[matching,page]);
  const loadApps=async()=>{
    attemptedLoad.current=true;
    setLoadingApps(true);
    try{
      if(!appBridge)throw new Error();
      setApps(await appBridge.listApps());
      setError('');
    }catch{
      setError(t("فهرست برنامه‌ها در دسترس نیست."));
    }finally{
      setLoadingApps(false);
    }
  };
  useEffect(()=>{
    if(appMode!=='all'&&!apps.length&&!loadingApps&&!attemptedLoad.current)void loadApps();
  },[appMode,apps.length,loadingApps]);
  useEffect(()=>{
    if(appMode==='all'||!appBridge?.appIcons||!visibleApps.length)return;
    const missing=visibleApps.filter(a=>!(a.id in appIconsRef.current)).map(a=>a.id);
    if(!missing.length)return;
    let active=true;
    const run=setTimeout(()=>{void appBridge.appIcons(missing).then(result=>{
      if(!active||!result||!Object.keys(result).length)return;
      setAppIcons(curr=>({...curr,...result}));
    }).catch(()=>undefined);},100);
    return()=>{active=false;clearTimeout(run);};
  },[appMode,visibleApps]);
  if(!appTrafficReady)return <View style={[xrayStyles.card,{backgroundColor:p.panel,borderRadius:p.surfaceRadius,borderColor:p.line,alignItems:'center'}]}><ActivityIndicator color={p.accent}/></View>;
  const control=(label:string,onPress:()=>void)=><Pressable accessibilityRole="button" onPress={onPress}
    style={({pressed})=>[xrayStyles.engine,{borderColor:p.line,borderRadius:p.controlRadius,backgroundColor:pressed?p.raised:p.panelAlt}]}>
    <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[xrayStyles.engineLabel,{color:p.ink}]}>{label}</ControlLabel>
  </Pressable>;
  const selectedCount=packages[appMode].length;
  return <View style={[xrayStyles.card,{backgroundColor:p.panel,borderRadius:p.surfaceRadius,borderColor:p.line}]}>
    <View style={[xrayStyles.headerRow,{flexDirection:rowDir}]}>
      <Text accessibilityRole="header" style={[xrayStyles.panelHeading,{color:p.ink,textAlign:align,writingDirection:dir}]}>{t("ترافیک برنامه‌ها")}</Text>
      {appMode!=='all'&&<View style={[xrayStyles.countBadge,{backgroundColor:selectedCount>0?p.accentSoft:p.panelAlt,borderColor:selectedCount>0?p.accent:p.line}]}>
        <Text numberOfLines={1} style={[xrayStyles.countBadgeText,{color:selectedCount>0?p.accent:p.muted,writingDirection:dir}]}>
          {selectedCount.toLocaleString(locale)} {t("برنامه انتخاب شده")}
        </Text>
      </View>}
    </View>
    <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:dir}]}>{t("تنظیمات شبکه و مسیریابی از اتصال بعدی اعمال می‌شن.")}</Text>
    <View accessibilityRole="radiogroup" style={[xrayStyles.engines,{flexDirection:rowDir}]}>{([['all',t("همه")],['include',t("فقط انتخابی‌ها")],['exclude',t("به‌جز انتخابی‌ها")]] as const).map(([m,label])=>{
      const selected=appMode===m;
      return <Pressable key={m} accessibilityRole="radio" accessibilityState={{checked:selected}} onPress={()=>{setAppMode(m);setPage(0);if(m!=='all'&&!apps.length&&!loadingApps)void loadApps();}}
        style={({pressed})=>[xrayStyles.engine,{borderColor:selected?p.accent:p.line,borderWidth:selected?1.5:1,borderRadius:p.controlRadius,backgroundColor:selected?p.accentSoft:pressed?p.raised:p.panelAlt}]}>
        <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[xrayStyles.engineLabel,{color:selected?p.accent:p.ink,fontWeight:selected?'600':'500'}]}>{label}</ControlLabel>
      </Pressable>;
    })}</View>
    {appMode!=='all'&&<>
      <View style={xrayStyles.searchBlock}>
        <View style={[xrayStyles.searchHeader,{flexDirection:rowDir}]}>
          <Text style={[xrayStyles.note,{color:p.muted,textAlign:align,writingDirection:dir,flex:1}]}>{t("جست‌وجوی برنامه")}</Text>
          {!!appFilter&&<Pressable accessibilityRole="button" accessibilityLabel={ui(language,'پاک کردن','Clear')}
            hitSlop={8} onPress={()=>{setAppFilter('');setPage(0);}}
            style={({pressed})=>[xrayStyles.clearSearch,pressed&&xrayStyles.pressed]}>
            <Text style={[xrayStyles.clearSearchText,{color:p.accent}]}>{ui(language,'پاک کردن','Clear')}</Text>
          </Pressable>}
        </View>
        <TextInput style={[xrayStyles.input,xrayStyles.searchInput,{color:p.ink,backgroundColor:p.field,borderColor:searchFocused?p.accent:p.line,borderWidth:searchFocused?1.5:1,borderRadius:p.controlRadius,textAlign:align,writingDirection:dir}]}
          accessibilityLabel={t("جست‌وجوی برنامه")} placeholder={t("جست‌وجوی برنامه")} placeholderTextColor={p.muted}
          autoCapitalize="none" autoCorrect={false} value={appFilter}
          onFocus={()=>setSearchFocused(true)} onBlur={()=>setSearchFocused(false)}
          onChangeText={value=>{setAppFilter(value);setPage(0);}} maxLength={100}/>
      </View>
      {loadingApps&&<View style={xrayStyles.loadingRow} accessibilityLiveRegion="polite">
        <ActivityIndicator color={p.accent}/>
      </View>}
      {!loadingApps&&apps.length>0&&!matching.length&&<Text style={[xrayStyles.emptyText,{color:p.muted,writingDirection:dir}]}>
        {ui(language,'برنامه‌ای با این نام پیدا نشد.','No matching apps found.')}
      </Text>}
      {!loadingApps&&visibleApps.map(a=>{
        const checked=packages[appMode].includes(a.id);
        return <Pressable key={a.id} accessibilityRole="checkbox" accessibilityLabel={a.name} accessibilityState={{checked}}
          style={({pressed})=>[xrayStyles.subRow,xrayStyles.appRow,{flexDirection:rowDir,borderRadius:p.controlRadius,borderWidth:checked?1.5:1,borderColor:checked?p.accent:p.line,backgroundColor:checked?p.accentSoft:pressed?p.raised:p.panelAlt}]}
          onPress={()=>setPackages(curr=>({...curr,[appMode]:checked?curr[appMode].filter(id=>id!==a.id):[...curr[appMode],a.id]}))}>
          {appIcons[a.id]?<Image accessible={false} importantForAccessibility="no" source={{uri:appIcons[a.id]}} style={xrayStyles.appIcon}/>:<View accessible={false} style={[xrayStyles.appIcon,{backgroundColor:p.accentSoft,alignItems:'center',justifyContent:'center'}]}><Text style={[xrayStyles.engineLabel,{color:p.ink}]}>{a.name.trim().slice(0,1)||'?'}</Text></View>}
          <View style={xrayStyles.appCopy}>
            <Text style={[xrayStyles.engineLabel,{color:p.ink,textAlign:align,writingDirection:'auto'}]} numberOfLines={1}>{a.name}</Text>
            <Text style={[xrayStyles.small,{color:p.muted,textAlign:align,writingDirection:'ltr'}]} numberOfLines={1}>{a.id}</Text>
          </View>
          <View importantForAccessibility="no" style={[xrayStyles.checkbox,{borderColor:checked?p.accent:p.line,backgroundColor:checked?p.accent:'transparent'}]}>
            {checked&&<Svg width={12} height={12} viewBox="0 0 16 16" accessible={false}>
              <Path d="M3.2 8.4 6.5 11.7 12.8 4.8" fill="none" stroke={p.actionInk} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"/>
            </Svg>}
          </View>
        </Pressable>;
      })}
      {!loadingApps&&matching.length>pageSize&&<View style={[xrayStyles.pagerRow,{flexDirection:rowDir}]}>
        {page>0&&control(t("صفحهٔ قبل"),()=>setPage(page-1))}
        <Text style={[xrayStyles.pageIndicator,{color:p.muted}]}>{(page+1).toLocaleString(locale)} / {totalPages.toLocaleString(locale)}</Text>
        {(page+1)*pageSize<matching.length&&control(t("صفحهٔ بعد"),()=>setPage(page+1))}
      </View>}
    </>}
    {!!error&&<Text accessibilityLiveRegion="polite" style={[xrayStyles.note,{color:p.danger,textAlign:align,writingDirection:dir}]}>{error}</Text>}
  </View>;
}

const xrayStyles = StyleSheet.create({
  card: {borderWidth:1, padding:16, gap:12},
  headerRow: {direction:'ltr', alignItems:'center', justifyContent:'space-between', gap:8, flexWrap:'wrap'},
  panelHeading: {fontSize:16, lineHeight:24, fontWeight:'600', flexShrink:1},
  countBadge: {borderWidth:1, borderRadius:8, paddingHorizontal:8, paddingVertical:3, alignItems:'center', justifyContent:'center'},
  countBadgeText: {fontSize:11.5, lineHeight:16, fontWeight:'600', includeFontPadding:false, fontVariant:['tabular-nums']},
  disclosure: {direction:'ltr', minHeight:48, paddingHorizontal:12, alignItems:'center', justifyContent:'space-between', borderWidth:1, gap:8},
  cardTitle: {fontSize:15, lineHeight:22, fontWeight:'600', flexShrink:1},
  sectionTitle: {fontSize:15, lineHeight:22, fontWeight:'600', marginTop:4, flexShrink:1},
  note: {fontSize:13, lineHeight:21},
  searchBlock: {gap:6},
  searchHeader: {direction:'ltr', alignItems:'center', justifyContent:'space-between', gap:8},
  clearSearch: {minHeight:32, paddingHorizontal:8, justifyContent:'center'},
  clearSearchText: {fontSize:12.5, fontWeight:'600'},
  pressed: {opacity:0.75},
  loadingRow: {paddingVertical:20, alignItems:'center', justifyContent:'center'},
  emptyText: {fontSize:13, lineHeight:21, textAlign:'center', paddingVertical:16},
  engines: {direction:'ltr', gap:8, flexWrap:'wrap'},
  engine: {minHeight:44, flexGrow:1, flexBasis:0, minWidth:100, paddingHorizontal:12, paddingVertical:8, alignItems:'center', justifyContent:'center', borderWidth:1},
  toggleRow: {direction:'ltr', minHeight:48, paddingHorizontal:12, paddingVertical:8, alignItems:'center', justifyContent:'space-between', borderWidth:1, gap:10},
  engineLabel: {fontSize:13.5, fontWeight:'600'},
  subRow: {minHeight:44, padding:12, borderWidth:1, justifyContent:'center'},
  appRow: {direction:'ltr', alignItems:'center', gap:12, minHeight:56},
  appIcon: {width:36, height:36, borderRadius:10},
  appCopy: {flex:1, minWidth:0, gap:2},
  checkbox: {width:20, height:20, borderRadius:6, borderWidth:1.5, alignItems:'center', justifyContent:'center', flexShrink:0},
  pagerRow: {direction:'ltr', alignItems:'center', gap:8},
  pageIndicator: {fontSize:12.5, fontWeight:'600', fontVariant:['tabular-nums'], paddingHorizontal:4},
  small: {fontSize:12, lineHeight:17},
  input: {borderWidth:1, padding:12, minHeight:48, textAlign:'left', writingDirection:'ltr', fontFamily:'monospace'},
  searchInput: {fontFamily:undefined},
});
