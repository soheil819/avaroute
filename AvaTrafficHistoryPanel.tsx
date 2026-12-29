import React,{useEffect,useRef,useState} from 'react';
import {AppState,NativeModules,Pressable,Share,StyleSheet,View} from 'react-native';
import Svg,{Line,Rect,Circle,Path} from 'react-native-svg';
import {Text} from './AvaText';
import {ui,isRtlLanguage,formatLocale,type AppLanguage} from './AppLanguage';
import {getLayoutTokens,type LayoutTheme,type ColorScheme} from './AvaTheme';
import {byteValue,trafficPercent,formatTrafficPercent} from './DebugTraffic';
import AvaManualTrafficPanel from './AvaManualTrafficPanel';

type Row={day:string;engine:string;up:number;down:number;samples:number;gaps:number};
type Bounds={oldest:string;today:string};
type Compared={day:string;phone:number;server:number;intervals:number;gaps:number};
const bridge=NativeModules.AvaTrafficHistory as undefined|{
  bounds():Promise<Bounds>;pickDate(start:string):Promise<string|null>;report(from:string,to:string):Promise<Row[]>;comparisonReport?(from:string,to:string):Promise<Compared[]>;
};
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const day=(d:Date)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const engineLabels:Record<string,string>={xray:'Xray',wireguard:'WireGuard',amneziawg:'AmneziaWG',openvpn:'OpenVPN',sstp:'SSTP',l2tp:'L2TP/IPsec',anyconnect:'AnyConnect',mmdssh:'SSH (Xray)'};
type HistoryResult={from:string;to:string;rows:Row[];compared:Compared[]};
function sameHistoryResult(a:HistoryResult|null,b:HistoryResult):boolean{
  if(!a||a.from!==b.from||a.to!==b.to||a.rows.length!==b.rows.length||a.compared.length!==b.compared.length)return false;
  for(let i=0;i<a.rows.length;i++){
    const x=a.rows[i],y=b.rows[i];
    if(x.day!==y.day||x.engine!==y.engine||x.up!==y.up||x.down!==y.down||x.samples!==y.samples||x.gaps!==y.gaps)return false;
  }
  for(let i=0;i<a.compared.length;i++){
    const x=a.compared[i],y=b.compared[i];
    if(x.day!==y.day||x.phone!==y.phone||x.server!==y.server||x.intervals!==y.intervals||x.gaps!==y.gaps)return false;
  }
  return true;
}
export default function AvaTrafficHistoryPanel({language,layoutTheme,colorScheme,active=true}:{language:AppLanguage;layoutTheme:LayoutTheme;colorScheme?:ColorScheme;active?:boolean}){
  const [bounds,setBounds]=useState<Bounds|null>(null);
  const [from,setFrom]=useState(''),[to,setTo]=useState('');
  const [result,setResult]=useState<HistoryResult|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const [showDifference,setShowDifference]=useState(false);
  const reading=useRef(false),range=useRef(''),hasResult=useRef(false);
  hasResult.current=!!result;
  range.current=from+'|'+to;
  const p=getLayoutTokens(layoutTheme,colorScheme),rtl=isRtlLanguage(language),t=(fa:string,en:string)=>ui(language,fa,en);
  const textStyle={color:p.ink,textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  const noteStyle={...textStyle,color:p.muted,fontSize:12,lineHeight:20};
  const rowDir={direction:'ltr' as const,flexDirection:rtl?'row-reverse' as const:'row' as const};
  const valid=!!bounds&&datePattern.test(from)&&datePattern.test(to)&&from>=bounds.oldest&&to<=bounds.today&&from<=to;
  useEffect(()=>{
    let alive=true;
    void bridge?.bounds().then(b=>{
      if(!alive)return;
      setBounds(b);setFrom(b.today);setTo(b.today);
    }).catch(()=>{if(alive)setError(true)});
    return()=>{alive=false};
  },[]);
  const pick=async(begin:boolean)=>{
    if(!bridge||busy)return;
    try{
      const latest=await bridge.bounds();setBounds(latest);
      const value=await bridge.pickDate(begin?from:to);
      if(value&&datePattern.test(value)){setResult(null);if(begin)setFrom(value);else setTo(value);}
    }catch{setError(true);}
  };
  const preset=async(days:number)=>{
    if(!bridge||busy)return;
    try{
      const b=await bridge.bounds();setBounds(b);
      const d=new Date();d.setDate(d.getDate()-(days-1));
      setResult(null);setFrom(day(d)<b.oldest?b.oldest:day(d));setTo(b.today);
    }catch{setError(true);}
  };
  const load=async(silent=false)=>{
    if(!bridge||!valid||reading.current||AppState.currentState!=='active')return;
    const request=from+'|'+to;
    const showBusy=!silent||!hasResult.current;
    reading.current=true;
    if(showBusy)setBusy(true);
    if(!silent)setError(false);
    try{
      const [rows,compared]=await Promise.all([bridge.report(from,to),bridge.comparisonReport?.(from,to)??Promise.resolve([])]);
      if(!Array.isArray(rows)||rows.some(r=>!r||!datePattern.test(r.day)||r.day<from||r.day>to||!byteValue(r.up)||!byteValue(r.down)||!byteValue(r.samples)||!byteValue(r.gaps)||!(r.engine in engineLabels)))throw Error();
      if(!Array.isArray(compared)||compared.some(r=>!r||!datePattern.test(r.day)||r.day<from||r.day>to||!byteValue(r.phone)||!byteValue(r.server)||!byteValue(r.intervals)||!byteValue(r.gaps)))throw Error();
      if(range.current===request){
        const next:HistoryResult={from,to,rows,compared};
        hasResult.current=true;
        setResult(prev=>sameHistoryResult(prev,next)?prev:next);
        setError(false);
      }
    }catch{if(range.current===request&&!silent)setError(true);}
    finally{reading.current=false;if(showBusy)setBusy(false);}
  };
  // Refresh only the local database while this screen is mounted and visible.
  useEffect(()=>{
    if(!valid||!active)return;
    void load(hasResult.current);
    const timer=setInterval(()=>void load(true),5000);
    const listener=AppState.addEventListener('change',state=>{if(state==='active')void load(true);});
    return()=>{clearInterval(timer);listener.remove();};
  },[from,to,valid,active]);
  const grouped=new Map<string,{up:number;down:number;samples:number;gaps:number;engines:string[]}>();
  for(const row of result?.rows??[]){
    const g=grouped.get(row.day)??{up:0,down:0,samples:0,gaps:0,engines:[]};
    g.up+=row.up;g.down+=row.down;g.samples+=row.samples;g.gaps+=row.gaps;g.engines.push(engineLabels[row.engine]);grouped.set(row.day,g);
  }
  const totals=[...grouped.values()].reduce((s,r)=>({up:s.up+r.up,down:s.down+r.down,gaps:s.gaps+r.gaps}),{up:0,down:0,gaps:0});
  const paired=result?.compared.filter(r=>r.intervals>0)??[];
  const pairedTotals=paired.reduce((s,r)=>({phone:s.phone+r.phone,server:s.server+r.server,intervals:s.intervals+r.intervals}),{phone:0,server:0,intervals:0});
  const gaps=result?.compared.reduce((s,r)=>s+r.gaps,0)??0;
  const fmt=(n:number)=>n.toLocaleString(formatLocale(language))+' B ('+(n/1e9).toFixed(3)+' GB)';
  const button=(label:string,action:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled}
    onPress={action} style={({pressed})=>[styles.button,{backgroundColor:p.panelAlt,borderColor:p.line,borderRadius:p.controlRadius,opacity:disabled ? .45 : pressed ? .78 : 1}]}><Text style={{color:p.ink,textAlign:'center',fontWeight:'600'}}>{label}</Text></Pressable>;
  const metric=(label:string,n:number)=><View style={{gap:3}}><Text style={noteStyle}>{label}</Text><Text selectable style={[textStyle,{fontWeight:'600',writingDirection:'ltr',fontVariant:['tabular-nums']}]}>{fmt(n)}</Text></View>;
  return <View style={[styles.card,{backgroundColor:p.panel,borderColor:p.line,borderRadius:p.surfaceRadius}]}>
    <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('تاریخچهٔ مصرف ۶۰ روزه','60-day traffic history')}</Text>
    <Text style={noteStyle}>{t('فقط بایت‌های ثبت‌شدهٔ موتور VPN، حتی وقتی صفحهٔ برنامه بسته است و سرویس فعال مانده. بدون آدرس مقصد، لینک ساب یا محتوای ترافیک.','Only recorded VPN-engine bytes, including when the app screen is closed and the service is alive. No destinations, subscription links or traffic content.')}</Text>
    <View style={[styles.row,rowDir]}>
      {button(t('از تاریخ','From')+': '+(from||'—'),()=>void pick(true),!bridge||busy)}
      {button(t('تا تاریخ','To')+': '+(to||'—'),()=>void pick(false),!bridge||busy)}
    </View>
    <View style={[styles.row,rowDir]}>
      {button(t('امروز','Today'),()=>void preset(1),!bridge||busy)}
      {button(t('۷ روز','7 days'),()=>void preset(7),!bridge||busy)}
      {button(t('۳۰ روز','30 days'),()=>void preset(30),!bridge||busy)}
      {button(t('۶۰ روز','60 days'),()=>void preset(60),!bridge||busy)}
    </View>
    {button(busy?t('در حال خواندن…','Loading…'):t('دریافت گزارش','Get report'),()=>void load(),!valid||busy)}
    {from&&to&&!valid&&<Text style={noteStyle}>{t('بازه باید در ۶۰ روز اخیر و تاریخ شروع قبل یا برابر پایان باشد.','Choose an inclusive range within the last 60 days.')}</Text>}
    {error&&<Text style={noteStyle}>{t('خواندن تاریخچه ناموفق بود. دوباره تلاش کن.','Could not read the history. Try again.')}</Text>}
    {!bridge&&<Text style={noteStyle}>{t('تاریخچهٔ بومی در این بیلد در دسترس نیست.','Native history is unavailable in this build.')}</Text>}
    {result&&<>
      <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('اختلاف مصرف گوشی و سرور','Phone vs server usage')}</Text>
      <Text style={noteStyle}>{t('در اتصال‌های دارای لینک اشتراک HTTPS، شمارندهٔ سرور هر دقیقه در خود سرویس VPN خوانده می‌شود؛ بدون باز بودن صفحه. فقط بازه‌های دارای دو نمونهٔ معتبر با هم مقایسه می‌شوند.','For connections with a known HTTPS subscription, the VPN service reads the server counter every minute even with the screen closed. Only intervals with two valid observations are compared.')}</Text>
      {!bridge?.comparisonReport&&<Text style={noteStyle}>{t('پایش اختلاف در این نسخه در دسترس نیست.','Comparison is unavailable in this build.')}</Text>}
      {paired.length?<>
        {metric(t('مصرف گوشی در نمونه‌های مشترک','Phone in matched intervals'),pairedTotals.phone)}
        {metric(t('مصرف حساب سرور در نمونه‌های مشترک','Server account in matched intervals'),pairedTotals.server)}
        {metric(t('اختلاف (سرور منهای گوشی)','Difference (server minus phone)'),pairedTotals.server-pairedTotals.phone)}
        <View style={{gap:3}}>
          <Text style={noteStyle}>{t('درصد اختلاف نسبت به گوشی','Percentage difference relative to phone')}</Text>
          <Text selectable style={[textStyle,{fontWeight:'600',writingDirection:'ltr'}]}>{formatTrafficPercent(trafficPercent(pairedTotals.phone,pairedTotals.server))}</Text>
        </View>
        <Text style={noteStyle}>{t('درصد کل از مجموع نمونه‌های مشترک محاسبه می‌شود، نه میانگین درصدهای روزانه. با مصرف صفر گوشی، درصد تعریف نمی‌شود.','The range percentage is calculated from matched totals, not the average of daily percentages. With zero phone usage, the percentage is undefined.')}</Text>
        <Text style={noteStyle}>{pairedTotals.intervals} {t('بازهٔ معتبر','matched intervals')} · {gaps} {t('وقفهٔ ثبت‌شده','recorded gaps')}</Text>
        <ComparisonChart from={result.from} to={result.to} rows={result.compared} ink={p.ink} muted={p.muted} line={p.line}
          phoneColor={layoutTheme==='atlas'?'#006D9E':'#55C7F6'} serverColor={layoutTheme==='atlas'?'#A95500':'#F8B85E'}
          phoneLabel={t('مصرف گوشی','Phone usage')} serverLabel={t('مصرف سرور','Server usage')} rtl={rtl}/>
        <Text style={noteStyle}>{t('هر دو خط روی یک مقیاس حجمی قرار دارند. روز بدون نمونهٔ مشترک، در نمودار خالی می‌ماند؛ خط صفر یعنی مصرف ثبت‌شده صفر بوده است.','Both lines share the same usage scale. Days without matched samples are blank; zero is shown only for measured zero usage.')}</Text>
        {button(showDifference?t('پنهان کردن نمودار اختلاف','Hide difference chart'):t('نمایش نمودار اختلاف','Show difference chart'),()=>setShowDifference(v=>!v))}
        {showDifference&&<>
          <DifferenceChart from={result.from} to={result.to} rows={result.compared} ink={p.ink} muted={p.muted} line={p.line} label={t('نمودار اختلاف روزانه','Daily difference chart')}/>
          <Text style={noteStyle}>{t('بالای خط: سرور بیشتر؛ پایین خط: گوشی بیشتر؛ نقطه: اختلاف صفر؛ بدون علامت: دادهٔ مقایسه‌ای نداریم.','Above: server higher; below: phone higher; dot: zero difference; blank: no comparable data.')}</Text>
        </>}
        {button(t('اشتراک گزارش اختلاف','Share comparison report'),()=>void Share.share({message:[
          'AvaRoute matched traffic (bytes) '+result.from+' – '+result.to,
          'Date,Phone,Server,Server minus phone,Matched intervals,Gaps,Difference percent relative to phone',
          ...result.compared.map(r=>[r.day,r.intervals?r.phone:'',r.intervals?r.server:'',r.intervals?r.server-r.phone:'',r.intervals,r.gaps,r.intervals?(trafficPercent(r.phone,r.server)??''):''].join(','))
        ].join('\n')}).catch(()=>undefined))}
      </>:<Text style={noteStyle}>{t('هنوز نمونهٔ مشترک معتبری در این بازه ثبت نشده. اختلاف نامشخص است، نه صفر.','No valid matched intervals in this range. Difference is unknown, not zero.')}</Text>}
      <Text style={noteStyle}>{t('گزارش فقط بخش مشترک نمونه‌هاست، نه کل مصرف روز. ترافیک قبل از اولین نمونه، پس از آخرین نمونه، قطعی‌ها یا موتور بدون شمارنده پوشش ندارد. اشتراک روی دستگاه دیگر، تأخیر سرور و سربار پروتکل ممکن است اختلاف ایجاد کند.','Only matched samples are reported, not the entire day. Traffic before the first or after the last sample, disconnects and unsupported engines are not covered. Shared accounts, delayed reporting and protocol overhead can cause differences.')}</Text>
      {!!result.compared.length&&[...result.compared].reverse().map(r=><View key={'comparison:'+r.day} style={[styles.daily,{borderColor:p.line}]}>
        <Text style={[textStyle,{fontWeight:'600'}]}>{r.day}</Text>
        <Text style={noteStyle}>{r.intervals?`${t('گوشی','Phone')}: ${fmt(r.phone)} · ${t('سرور','Server')}: ${fmt(r.server)}`:t('مقایسه نامشخص','Comparison unavailable')}</Text>
        {!!r.intervals&&<>
          <Text selectable style={textStyle}>{t('اختلاف','Difference')}: {fmt(r.server-r.phone)}</Text>
          <Text selectable style={textStyle}>{t('درصد اختلاف نسبت به گوشی','Percentage difference relative to phone')}: <Text style={{writingDirection:'ltr'}}>{formatTrafficPercent(trafficPercent(r.phone,r.server))}</Text></Text>
        </>}
        {!!r.gaps&&<Text style={noteStyle}>{r.gaps} {t('وقفه','gaps')}</Text>}
      </View>)}
      <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('کل مصرف ثبت‌شدهٔ گوشی','All recorded phone traffic')}</Text>
      <Text style={noteStyle}>{result.from+' → '+result.to} · {grouped.size} {t('روز دارای نمونه','days with samples')}</Text>
      {grouped.size?<>
        {metric(t('ارسال در بازه','Upload in range'),totals.up)}
        {metric(t('دریافت در بازه','Download in range'),totals.down)}
        {metric(t('مجموع در بازه','Total in range'),totals.up+totals.down)}
        {totals.gaps>0&&<Text style={noteStyle}>{t('ریست شمارنده ثبت شده؛ گزارش ممکن است ناقص باشد.','A counter reset was observed; totals may be incomplete.')}</Text>}
        {button(t('اشتراک گزارش','Share report'),()=>void Share.share({message:[
          'AvaRoute on-device traffic (bytes) '+result.from+' – '+result.to,
          'Date,Engine,Upload,Download,Total,Counter gaps',
          ...result.rows.map(r=>[r.day,engineLabels[r.engine],r.up,r.down,r.up+r.down,r.gaps].join(',')),
          'Measured total,, '+totals.up+', '+totals.down+', '+(totals.up+totals.down)+', '+totals.gaps
        ].join('\n')}).catch(()=>undefined))}
        {[...grouped].reverse().map(([date,r])=><View key={date} style={[styles.daily,{borderColor:p.line}]}>
          <Text style={[textStyle,{fontWeight:'600'}]}>{date} · {r.engines.join(' / ')}</Text>
          <Text selectable style={noteStyle}>↑ {fmt(r.up)} · ↓ {fmt(r.down)}</Text>
          <Text selectable style={textStyle}>{t('مجموع','Total')}: {fmt(r.up+r.down)}</Text>
        </View>)}
      </>:<Text style={noteStyle}>{t('هیچ نمونه‌ای برای این بازه ثبت نشده؛ این به معنی مصرف صفر نیست.','No samples in this range; this does not mean zero usage.')}</Text>}
    </>}
    {valid&&<AvaManualTrafficPanel key={from+'|'+to} from={from} to={to} phone={grouped} language={language} layoutTheme={layoutTheme} colorScheme={colorScheme}
      chart={rows=><ComparisonChart from={from} to={to} rows={rows} ink={p.ink} muted={p.muted} line={p.line}
        phoneColor={layoutTheme==='atlas'?'#006D9E':'#55C7F6'} serverColor={layoutTheme==='atlas'?'#A95500':'#F8B85E'}
        phoneLabel={t('گوشی (ثبت‌شده)','Phone (recorded)')} serverLabel={t('سرور (دستی)','Server (manual)')} rtl={rtl}/>}/>}
    <Text style={noteStyle}>{t('روزها طبق تاریخ محلی گوشی هستند؛ نمونه‌ای که از نیمه‌شب عبور کند به روز پایان نمونه تعلق دارد. ثبت روی دیسک معمولاً تا ۱۰ ثانیه تأخیر دارد. قطع ناگهانی یا موتور بدون شمارنده (IKEv2، SSH مستقل، Just DNS) ممکن است پوشش را ناقص کند. ترافیک پیش از نصب این نسخه قابل بازیابی نیست.','Days use the phone’s local date; an interval crossing midnight is attributed to its ending day. Disk writes can lag by around 10 seconds. Abrupt termination or unsupported engines (IKEv2, standalone SSH, Just DNS) can leave gaps. Traffic before this build cannot be recovered.')}</Text>
  </View>;
}
/** Both series share exactly the same matched windows, dates and scale. */
export function ComparisonChart({from,to,rows,ink,muted,line,phoneColor,serverColor,phoneLabel,serverLabel,rtl=false}:{
  from:string;to:string;rows:Compared[];ink:string;muted:string;line:string;phoneColor:string;serverColor:string;phoneLabel:string;serverLabel:string;rtl?:boolean;
}){
  const days:string[]=[];
  const date=new Date(from+'T12:00:00');
  while(day(date)<=to&&days.length<60){days.push(day(date));date.setDate(date.getDate()+1);}
  const byDay=new Map(rows.filter(r=>r.intervals>0).map(r=>[r.day,r]));
  const peak=Math.max(0,...Array.from(byDay.values(),r=>Math.max(r.phone,r.server)));
  // Use decimal units and a shared zero-based axis; preserve measured zeros.
  const unit=peak>=1e9?1e9:peak>=1e6?1e6:peak>=1e3?1e3:1;
  const unitLabel=unit===1e9?'GB':unit===1e6?'MB':unit===1e3?'KB':'B';
  const magnitude=Math.max(1,peak/unit);
  const power=10**Math.floor(Math.log10(magnitude));
  const upper=([1,2,5,10].find(v=>v*power>=magnitude)??10)*power*unit;
  const label=(value:number)=>Number((value/unit).toPrecision(3))+' '+unitLabel;
  const left=12,right=308,top=10,bottom=130,step=(right-left)/Math.max(1,days.length-1);
  const x=(i:number)=>days.length===1?(left+right)/2:left+i*step;
  const y=(v:number)=>bottom-(bottom-top)*v/upper;
  const radius=Math.min(3,Math.max(1.4,step*.3));
  const points=(which:'phone'|'server')=>{
    let pen=false;
    const path:string[]=[];
    const marks:{x:number;y:number;day:string}[]=[];
    days.forEach((d,i)=>{
      const row=byDay.get(d);
      if(!row){pen=false;return;}
      const xx=x(i),yy=y(row[which]);
      path.push((pen?'L':'M')+xx.toFixed(2)+' '+yy.toFixed(2));
      marks.push({x:xx,y:yy,day:d});pen=true;
    });
    return {d:path.join(' '),marks};
  };
  const phone=points('phone'),server=points('server');
  const legend=(color:string,name:string,dashed:boolean)=><View style={{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',gap:6}}>
    <Svg width={22} height={11} accessible={false}><Line x1={0} x2={22} y1={5} y2={5} stroke={color} strokeWidth={2.5} strokeDasharray={dashed?[4,3]:undefined}/></Svg>
    <Text style={{color:ink,fontSize:12,fontWeight:'600'}}>{name}</Text>
  </View>;
  return <View accessibilityLabel={phoneLabel+' / '+serverLabel} style={{gap:6}}>
    <View style={{direction:'ltr',flexDirection:rtl?'row-reverse':'row',flexWrap:'wrap',gap:16}}>{legend(phoneColor,phoneLabel,false)}{legend(serverColor,serverLabel,true)}</View>
    <Text style={{color:muted,fontSize:11,writingDirection:'ltr',fontVariant:['tabular-nums']}}>{label(upper)}</Text>
    <Svg viewBox="0 0 320 142" width="100%" height={142}>
      {[top,(top+bottom)/2,bottom].map(yy=><Line key={yy} x1={left} x2={right} y1={yy} y2={yy} stroke={line} strokeWidth={1}/>)}
      <Path d={phone.d} stroke={phoneColor} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" fill="none"/>
      <Path d={server.d} stroke={serverColor} strokeWidth={2.3} strokeDasharray={[5,3]} strokeLinecap="round" strokeLinejoin="round" fill="none"/>
      {phone.marks.map(m=><Circle key={'p:'+m.day} cx={m.x} cy={m.y} r={radius} fill={phoneColor}/>)}
      {server.marks.map(m=><Circle key={'s:'+m.day} cx={m.x} cy={m.y} r={radius+1} fill="none" stroke={serverColor} strokeWidth={1.4}/>)}
    </Svg>
    <Text style={{color:muted,fontSize:11,writingDirection:'ltr',fontVariant:['tabular-nums']}}>0 {unitLabel}</Text>
    <View style={{direction:'ltr',flexDirection:'row',justifyContent:'space-between'}}><Text style={{color:ink,fontSize:11,fontVariant:['tabular-nums']}}>{from}</Text><Text style={{color:ink,fontSize:11,fontVariant:['tabular-nums']}}>{to===from?'':to}</Text></View>
  </View>;
}
export function DifferenceChart({from,to,rows,ink,muted,line,label='Daily difference chart'}:{from:string;to:string;rows:Compared[];ink:string;muted:string;line:string;label?:string}){
  const days:string[]=[];
  const date=new Date(from+'T12:00:00');
  while(day(date)<=to&&days.length<60){days.push(day(date));date.setDate(date.getDate()+1);}
  const byDay=new Map(rows.filter(r=>r.intervals>0).map(r=>[r.day,r.server-r.phone]));
  const max=Math.max(1,...Array.from(byDay.values(),Math.abs));
  const width=320,half=52,center=64,step=width/Math.max(days.length,1);
  return <View style={{gap:4}} accessibilityLabel={label}>
    <Text style={{color:muted,fontSize:11,writingDirection:'ltr',fontVariant:['tabular-nums']}}>+{(max/1e6).toFixed(2)} MB</Text>
    <Svg viewBox="0 0 320 128" width="100%" height={128}>
      <Line x1={0} x2={width} y1={center} y2={center} stroke={line} strokeWidth={1}/>
      {days.map((d,i)=>{
        const value=byDay.get(d);if(value===undefined)return null;
        const x=i*step+step/2;
        if(value===0)return <Circle key={d} cx={x} cy={center} r={Math.min(3,step/3)} fill={muted}/>;
        const h=Math.max(1,Math.abs(value)/max*half);
        return <Rect key={d} x={x-Math.max(1,step*.65)/2} y={value>0?center-h:center} width={Math.max(1,step*.65)} height={h} rx={1} fill={value>0?'#F0A35D':'#55C8A1'}/>;
      })}
    </Svg>
    <Text style={{color:muted,fontSize:11,writingDirection:'ltr',fontVariant:['tabular-nums']}}>-{(max/1e6).toFixed(2)} MB</Text>
    <View style={{direction:'ltr',flexDirection:'row',justifyContent:'space-between'}}><Text style={{color:ink,fontSize:11,fontVariant:['tabular-nums']}}>{from}</Text><Text style={{color:ink,fontSize:11,fontVariant:['tabular-nums']}}>{to}</Text></View>
  </View>;
}
const styles=StyleSheet.create({card:{borderWidth:1,padding:14,gap:12},heading:{fontWeight:'600',fontSize:17},row:{flexDirection:'row',flexWrap:'wrap',gap:8},button:{flexGrow:1,minHeight:44,borderWidth:1,padding:9,justifyContent:'center'},daily:{borderTopWidth:1,paddingTop:8,gap:4}});
