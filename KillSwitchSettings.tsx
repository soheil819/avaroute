import React, {useEffect, useState} from 'react';
import {Alert, AppState, NativeModules, Platform, Pressable, Switch, View} from 'react-native';
import {Text} from './AvaText';
import type {LayoutPalette} from './AvaTheme';
import {isRtlLanguage, type AppLanguage} from './AppLanguage';

type State = {supported:boolean; alwaysOn:boolean|null; enabled:boolean|null};
const api = NativeModules.AvaAndroidSetup as undefined | {killSwitchStatus():Promise<State>; openKillSwitchSettings():Promise<boolean>};
const sameState = (a: State | null, b: State | null) =>
  a === b || (!!a && !!b && a.supported === b.supported && a.alwaysOn === b.alwaysOn && a.enabled === b.enabled);
export default function KillSwitchSettings({p,language,active=true}:{p:LayoutPalette; language:AppLanguage; active?:boolean}) {
  const [state,setState]=useState<State|null>(null);
  const [busy,setBusy]=useState(false);
  const available=Platform.OS==='android' && Number(Platform.Version)>=29 && !!api?.killSwitchStatus;
  const fa=language==='fa', rtl=isRtlLanguage(language);
  const t=(f:string,e:string)=>fa?f:e;
  const title=t('کیل‌سوییچ (Kill Switch)','Kill Switch');
  useEffect(()=>{
    if(!available||!active)return;
    let live=true,inFlight=false;
    const refresh=async()=>{
      if(!live||inFlight||AppState.currentState!=='active')return;
      inFlight=true;
      try{
        const next=await api!.killSwitchStatus();
        if(live)setState(prev=>sameState(prev,next)?prev:next);
      }catch{}
      finally{inFlight=false;}
    };
    void refresh();
    const sub=AppState.addEventListener('change',s=>{if(s==='active')void refresh();});
    const timer=setInterval(()=>void refresh(),2500);
    return()=>{live=false;sub.remove();clearInterval(timer);};
  },[available,active]);
  if(!available)return null;
  const on=state?.enabled===true;
  const open=async()=>{
    setBusy(true);
    try{if(!await api!.openKillSwitchSettings())throw Error();}
    catch{Alert.alert(title,t('تنظیمات گوشی ← VPN را باز کنید.','Open Android Settings → VPN.'));}
    finally{setBusy(false);}
  };
  const change=()=>Alert.alert(title,on?t('برای خاموش کردن، در تنظیمات VPN اندروید گزینهٔ مسدودسازی اتصال بدون VPN را خاموش کنید.','To disable, turn off Block connections without VPN in Android VPN settings.'):
    t('در تنظیمات VPN اندروید، آواروت را انتخاب کنید و Always-on VPN و Block connections without VPN را روشن کنید. در صورت قطع VPN، اینترنت برنامه‌ها مسدود می‌شود. در حالت فعال، Just DNS و مسیرهای خارج تونل ممکن است کار نکنند.','In Android VPN settings choose AvaRoute and enable Always-on VPN and Block connections without VPN. Apps lose internet when the VPN is down. Just DNS and excluded routes may not work.'),[
    {text:t('انصراف','Cancel'),style:'cancel'},
    {text:t('باز کردن تنظیمات VPN','Open VPN settings'),onPress:()=>void open()},
  ]);
  const textDir={textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  return <View style={{padding:16,borderRadius:p.surfaceRadius,borderColor:p.line,borderWidth:1,backgroundColor:p.panel,gap:9}}>
    <View style={{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',gap:12}}>
      <Text style={[{flex:1,color:p.ink,fontSize:15,lineHeight:22,fontWeight:'600'},textDir]}>{title}</Text>
      <Switch testID="ava-kill-switch-toggle" accessibilityLabel={title} value={on} disabled={busy} onValueChange={change} trackColor={{false:p.line,true:p.accentSoft}} thumbColor={on?p.accent:p.muted}/>
    </View>
    <Text style={[{color:p.muted,fontSize:13.5,lineHeight:22},textDir]}>{t('اختیاری و پیش‌فرض خاموش. قفل سیستمی اندروید حتی بعد از توقف برنامه، اتصال بیرون VPN را مسدود می‌کند.','Optional and off by default. Android’s system lockdown blocks non-VPN app traffic even if the app stops.')}</Text>
    <Text accessibilityLiveRegion="polite" style={[{color:on?p.success:p.muted,fontSize:13,lineHeight:20},textDir]}>{on?t('فعال؛ اندروید مسدودسازی را تأیید کرد.','On — Android confirms lockdown.'):state?.enabled===false?t('خاموش؛ محافظت فعال نیست.','Off — protection not enabled.'):t('وضعیت هنوز تأیید نشده.','Status not yet verified.')}</Text>
    <Pressable onPress={()=>void open()} disabled={busy} accessibilityRole="button" accessibilityState={{disabled:busy}}
      style={({pressed})=>[{minHeight:44,justifyContent:'center',paddingHorizontal:12,paddingVertical:10,borderRadius:p.controlRadius,backgroundColor:p.accentSoft},pressed&&!busy&&{opacity:.78},busy&&{opacity:.55}]}>
      <Text style={{color:p.accent,textAlign:'center',fontWeight:'600'}}>{t('تنظیمات VPN اندروید','Android VPN settings')}</Text>
    </Pressable>
  </View>;
}
