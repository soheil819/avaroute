import React,{useEffect,useRef,useState} from 'react';
import {Alert,NativeModules,Pressable,Share,StyleSheet,Switch,View} from 'react-native';
import {Text,TextInput} from './AvaText';
import {ui,isRtlLanguage,formatLocale,type AppLanguage} from './AppLanguage';
import {getLayoutTokens,type LayoutTheme,type ColorScheme} from './AvaTheme';
import {trafficPercent,formatTrafficPercent} from './DebugTraffic';
import {comparisonForManual,datesBetween,manualBytes,validManualRows,type ManualEntry,type ManualUnit,type PhoneDay} from './ManualTraffic';

type PlotRow={day:string;phone:number;server:number;intervals:number;gaps:number};
const bridge=NativeModules.AvaTrafficHistory as undefined|{
  pickDate(start:string):Promise<string|null>;
  manualReport?(from:string,to:string):Promise<unknown>;
  saveManual?(from:string,to:string,server:number,sameScope:boolean):Promise<void>;
  deleteManual?(from:string,to:string):Promise<void>;
};
export default function AvaManualTrafficPanel({from,to,phone,language,layoutTheme,colorScheme,chart}:{
  from:string;to:string;phone:ReadonlyMap<string,PhoneDay>;language:AppLanguage;layoutTheme:LayoutTheme;colorScheme?:ColorScheme;chart:(rows:PlotRow[])=>React.ReactNode;
}){
  const p=getLayoutTokens(layoutTheme,colorScheme),rtl=isRtlLanguage(language),t=(fa:string,en:string)=>ui(language,fa,en);
  const [entries,setEntries]=useState<ManualEntry[]>([]);
  const [mode,setMode]=useState<'day'|'range'>('day');
  const [chosen,setChosen]=useState(to),[input,setInput]=useState(''),[unit,setUnit]=useState<ManualUnit>('MB');
  const [sameScope,setScope]=useState(false),[busy,setBusy]=useState(true),[error,setError]=useState(''),[saved,setSaved]=useState(false);
  const ready=!!bridge?.manualReport&&!!bridge.saveManual&&!!bridge.deleteManual;
  const mounted=useRef(true),working=useRef(false);
  const start=mode==='range'?from:chosen,end=mode==='range'?to:chosen;
  const rangeKey=start+'|'+end;
  const selected=entries.find(e=>e.from===start&&e.to===end);
  const rangeEntry=from!==to?entries.find(e=>e.from===from&&e.to===to):undefined;
  const daily=entries.filter(e=>e.from===e.to);
  const days=datesBetween(from,to);
  const compare=rangeEntry?comparisonForManual(rangeEntry,phone):null;
  const dailyCompared=daily.map(e=>({e,c:comparisonForManual(e,phone)}));
  const plot:PlotRow[]=dailyCompared.flatMap(({e,c})=>c?[{day:e.from,phone:c.phone,server:c.server,intervals:1,gaps:c.gaps}]:[]);
  const bytes=manualBytes(input,unit);
  const fmt=(n:number)=>n.toLocaleString(formatLocale(language))+' B ('+(n/1e9).toFixed(3)+' GB)';
  const rowDir=rtl?'row-reverse' as const:'row' as const;
  const textStyle={color:p.ink,textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  const note={...textStyle,color:p.muted,fontSize:12,lineHeight:20};
  const button=(label:string,action:()=>void,disabled=false,active=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled,selected:active}} disabled={disabled} onPress={action}
    style={({pressed})=>[styles.button,{backgroundColor:active?p.accent:pressed&&!disabled?p.raised:p.panelAlt,borderColor:active?p.accent:p.line,borderRadius:p.controlRadius,opacity:disabled?.45:1}]}><Text style={{color:active?p.actionInk:p.ink,fontWeight:'600',textAlign:'center'}}>{label}</Text></Pressable>;
  const read=async()=>{
    if(!bridge?.manualReport)return;
    const rows=await bridge.manualReport(from,to);
    if(!validManualRows(rows,from,to))throw Error('Invalid manual rows');
    if(mounted.current)setEntries(rows);
  };
  useEffect(()=>{
    mounted.current=true;
    if(!ready){setBusy(false);return ()=>{mounted.current=false;};}
    void read().catch(()=>{if(mounted.current)setError(t('خواندن مقادیر دستی ناموفق بود.','Could not read manual values.'));}).finally(()=>{if(mounted.current)setBusy(false);});
    return ()=>{mounted.current=false;};
  },[]);
  useEffect(()=>{
    setInput(selected?String(selected.server):'');setUnit(selected?'B':'MB');setScope(selected?.sameScope??false);setSaved(false);
  },[rangeKey,selected?.server,selected?.sameScope]);
  const run=async(action:()=>Promise<void>)=>{
    if(working.current||busy||!ready)return;
    working.current=true;setBusy(true);setError('');setSaved(false);
    try{await action();await read();if(mounted.current)setSaved(true);}
    catch{if(mounted.current)setError(t('ذخیره یا حذف مقدار دستی ناموفق بود.','Could not save or delete the manual value.'));}
    finally{working.current=false;if(mounted.current)setBusy(false);}
  };
  const pick=async()=>{
    try{
      const value=await bridge?.pickDate(chosen);
      if(value){if(days.includes(value))setChosen(value);else setError(t('روز انتخابی باید داخل بازه گزارش باشد.','Choose a day inside the report range.'));}
    }catch{setError(t('انتخاب تاریخ ناموفق بود.','Could not select date.'));}
  };
  const remove=()=>Alert.alert(t('حذف مقدار دستی؟','Delete manual value?'),t('فقط مقدار واردشده برای این بازه حذف می‌شود.','Only the entered value for this exact period is removed.'),[
    {text:t('لغو','Cancel'),style:'cancel'},
    {text:t('حذف','Delete'),style:'destructive',onPress:()=>void run(()=>bridge!.deleteManual!(start,end))}
  ]);
  return <View style={[styles.card,{borderColor:p.line,backgroundColor:p.panel,borderRadius:p.surfaceRadius}]}>
    <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('مصرف دستی سرور','Manual server usage')}</Text>
    <Text style={note}>{t('اگر پنل آمار خودکار نمی‌دهد، مصرف ارسال و دریافت همان روز یا کل بازه را وارد کن؛ نه حجم باقیمانده یا شمارندهٔ تجمعی حساب. مقادیر دستی جایگزین گزارش خودکار نمی‌شوند.','If the panel does not report usage, enter combined upload and download for the exact day or range, not the remaining quota or lifetime account counter. Manual values do not replace automatic reports.')}</Text>
    {!ready?<Text style={note}>{t('ثبت دستی در این بیلد در دسترس نیست.','Manual entry is unavailable in this build.')}</Text>:<>
    <View style={[styles.row,{flexDirection:rowDir}]}>
      {button(t('ثبت روزانه','Per day'),()=>setMode('day'),busy,mode==='day')}
      {from!==to&&button(t('کل بازه','Entire range'),()=>setMode('range'),busy,mode==='range')}
    </View>
    {mode==='day'?button(t('روز','Day')+': '+chosen,()=>void pick(),busy):<Text style={[textStyle,{writingDirection:'ltr'}]}>{from+' → '+to}</Text>}
    <View style={[styles.row,{flexDirection:rowDir,alignItems:'center'}]}>
      <TextInput accessibilityLabel={t('مصرف سرور','Server usage')} value={input} onChangeText={v=>{setInput(v);setSaved(false);}} keyboardType="decimal-pad" editable={!busy} maxLength={28}
        placeholder={t('مثلاً ۱۲.۵','e.g. 12.5')} placeholderTextColor={p.muted} style={[styles.input,{color:p.ink,backgroundColor:p.panelAlt,borderColor:p.line,borderRadius:p.controlRadius,writingDirection:'ltr',textAlign:'left'}]}/>
      {(['B','MB','GB'] as ManualUnit[]).map(u=><View key={u}>{button(u,()=>{setUnit(u);setSaved(false);},busy,u===unit)}</View>)}
    </View>
    <Text style={note}>{bytes===null?t('مقدار عددی غیرمنفی وارد کن؛ هر MB برابر ۱٬۰۰۰٬۰۰۰ بایت است.','Enter a nonnegative value; 1 MB = 1,000,000 bytes.'):fmt(bytes)}</Text>
    <View style={[styles.row,{flexDirection:rowDir,alignItems:'center'}]}>
      <Switch accessibilityLabel={t('تأیید یکسان بودن بازه و حساب','Confirm matching period and account')} disabled={busy} value={sameScope} onValueChange={v=>{setScope(v);setSaved(false);}} trackColor={{false:p.line,true:p.accentSoft}} thumbColor={sameScope?p.accent:p.muted}/>
      <Text style={[note,{flex:1}]}>{t('تأیید می‌کنم عدد فقط مصرف همان حساب و همان بازهٔ محلی گوشی است و مجموع مصرف ثبت‌شدهٔ گوشی در این بازه مربوط به همان حساب است.','I confirm this is usage for the same account and local date period, and all recorded phone traffic in that period belongs to that account.')}</Text>
    </View>
    <View style={[styles.row,{flexDirection:rowDir}]}>
      {button(t('ذخیرهٔ مقدار دستی','Save manual value'),()=>{if(bytes!==null)void run(()=>bridge!.saveManual!(start,end,bytes,sameScope));},busy||bytes===null)}
      {!!selected&&button(t('حذف مقدار','Delete value'),remove,busy)}
    </View>
    {!!error&&<Text accessibilityLiveRegion="polite" style={[note,{color:p.danger}]}>{error}</Text>}{saved&&<Text accessibilityLiveRegion="polite" style={[note,{color:p.success,fontWeight:'600'}]}>{t('ذخیره شد.','Saved.')}</Text>}
    {rangeEntry&&<View style={[styles.daily,{borderColor:p.line}]}>
      <Text style={[textStyle,{fontWeight:'600'}]}>{t('کل بازه (دستی)','Entire range (manual)')}: {fmt(rangeEntry.server)}</Text>
      {compare?<><Text style={note}>{t('مصرف ثبت‌شدهٔ گوشی','Recorded phone usage')}: {fmt(compare.phone)}</Text>
        <Text selectable style={textStyle}>{t('اختلاف تخمینی دستی','Manual estimated difference')}: {fmt(compare.difference)}</Text>
          <Text selectable style={textStyle}>{t('درصد اختلاف تخمینی نسبت به گوشی','Estimated percentage difference relative to phone')}: <Text style={{writingDirection:'ltr'}}>{formatTrafficPercent(trafficPercent(compare.phone,compare.server))}</Text></Text></>:<Text style={note}>{t('اختلاف نامشخص؛ تأیید بازه و نمونهٔ گوشی در تمام روزها لازم است.','Difference unknown: matching scope and phone samples on every day are required.')}</Text>}
    </View>}
    {!!daily.length&&<>
      <Text style={[textStyle,{fontWeight:'600'}]}>{t('مقادیر روزانهٔ دستی','Manual daily values')} · {daily.length}/{days.length}</Text>
      {!!plot.length&&chart(plot)}
      {dailyCompared.map(({e,c})=><View key={e.from} style={[styles.daily,{borderColor:p.line}]}>
        <Text style={[textStyle,{fontWeight:'600'}]}>{e.from} · {t('سرور (دستی)','Server (manual)')}: {fmt(e.server)}</Text>
        {c?<><Text style={note}>{t('مصرف ثبت‌شدهٔ گوشی','Recorded phone usage')}: {fmt(c.phone)}</Text>
          <Text selectable style={textStyle}>{t('اختلاف تخمینی دستی','Manual estimated difference')}: {fmt(c.difference)}</Text>
          <Text selectable style={textStyle}>{t('درصد اختلاف تخمینی نسبت به گوشی','Estimated percentage difference relative to phone')}: <Text style={{writingDirection:'ltr'}}>{formatTrafficPercent(trafficPercent(c.phone,c.server))}</Text></Text></>:<Text style={note}>{t('اختلاف نامشخص؛ حساب/بازه یا نمونهٔ گوشی تأیید نشده.','Difference unknown: matching scope or phone sample is unavailable.')}</Text>}
      </View>)}
    </>}
    {!!entries.length&&button(t('اشتراک گزارش دستی','Share manual report'),()=>void Share.share({message:['AvaRoute manual server usage (bytes)','From,To,Entered server,Confirmed scope,Recorded phone,Estimated difference,Estimated percent relative to phone',...entries.map(e=>{const c=comparisonForManual(e,phone);return [e.from,e.to,e.server,e.sameScope,c?.phone??'',c?.difference??'',c?(trafficPercent(c.phone,c.server)??''):''].join(',');})].join('\n')}).catch(()=>undefined),busy)}
    <Text style={note}>{t('درصد اختلاف دستی با مصرف صفر گوشی تعریف نمی‌شود.','The manual difference percentage is undefined when phone usage is zero.')}</Text>
    <Text style={note}>{t('اختلاف دستی فقط تخمینی است و ممکن است نمونه‌های گوشی ناقص باشند. کل بازه مستقل از مقادیر روزانه است؛ بازه‌های هم‌پوشان جمع نمی‌شوند. فقط داده‌های ۶۰ روز اخیر روی گوشی ذخیره می‌شوند.','Manual differences are estimates; phone coverage may be incomplete. Entire-range values are independent of daily entries; overlapping periods are never added. Data is stored on this phone for the last 60 days only.')}</Text>
    </>}
  </View>;
}
const styles=StyleSheet.create({card:{borderWidth:1,padding:12,gap:10},heading:{fontSize:16,fontWeight:'600'},row:{direction:'ltr',flexDirection:'row',flexWrap:'wrap',gap:8},button:{flexGrow:1,minHeight:44,borderWidth:1,padding:8,justifyContent:'center'},input:{flexGrow:1,minWidth:100,minHeight:44,borderWidth:1,paddingHorizontal:10},daily:{borderTopWidth:1,paddingTop:8,gap:4}});
