import React,{useEffect,useState} from 'react';
import {NativeModules,Pressable,Share,StyleSheet,View} from 'react-native';
import {Text} from './AvaText';
import {ui,isRtlLanguage,formatLocale,type AppLanguage} from './AppLanguage';
import {getLayoutTokens,type LayoutTheme,type ColorScheme} from './AvaTheme';
import {byteValue} from './DebugTraffic';

type Row={day:string;engine:string;up:number;down:number;samples:number;gaps:number};
type Bounds={oldest:string;today:string};
const bridge=NativeModules.AvaTrafficHistory as undefined|{
  bounds():Promise<Bounds>;pickDate(start:string):Promise<string|null>;report(from:string,to:string):Promise<Row[]>;
};
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const day=(d:Date)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const engineLabels:Record<string,string>={xray:'Xray',wireguard:'WireGuard',amneziawg:'AmneziaWG',openvpn:'OpenVPN',sstp:'SSTP',anyconnect:'AnyConnect',mmdssh:'SSH (Xray)'};
export default function AvaTrafficHistoryPanel({language,layoutTheme,colorScheme}:{language:AppLanguage;layoutTheme:LayoutTheme;colorScheme?:ColorScheme}){
  const [bounds,setBounds]=useState<Bounds|null>(null);
  const [from,setFrom]=useState(''),[to,setTo]=useState('');
  const [result,setResult]=useState<{from:string;to:string;rows:Row[]}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const p=getLayoutTokens(layoutTheme,colorScheme),rtl=isRtlLanguage(language),t=(fa:string,en:string)=>ui(language,fa,en);
  const textStyle={color:p.ink,textAlign:rtl?'right' as const:'left' as const};
  const noteStyle={...textStyle,color:p.muted,fontSize:12,lineHeight:20};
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
  const load=async()=>{
    if(!bridge||!valid||busy)return;
    setBusy(true);setError(false);setResult(null);
    try{
      const rows=await bridge.report(from,to);
      if(!Array.isArray(rows)||rows.some(r=>!r||!datePattern.test(r.day)||r.day<from||r.day>to||!byteValue(r.up)||!byteValue(r.down)||!byteValue(r.samples)||!byteValue(r.gaps)||!(r.engine in engineLabels)))throw Error();
      setResult({from,to,rows});
    }catch{setError(true);}
    finally{setBusy(false);}
  };
  const grouped=new Map<string,{up:number;down:number;samples:number;gaps:number;engines:string[]}>();
  for(const row of result?.rows??[]){
    const g=grouped.get(row.day)??{up:0,down:0,samples:0,gaps:0,engines:[]};
    g.up+=row.up;g.down+=row.down;g.samples+=row.samples;g.gaps+=row.gaps;g.engines.push(engineLabels[row.engine]);grouped.set(row.day,g);
  }
  const totals=[...grouped.values()].reduce((s,r)=>({up:s.up+r.up,down:s.down+r.down,gaps:s.gaps+r.gaps}),{up:0,down:0,gaps:0});
  const fmt=(n:number)=>n.toLocaleString(formatLocale(language))+' B ('+(n/1e9).toFixed(3)+' GB)';
  const button=(label:string,action:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled}
    onPress={action} style={[styles.button,{backgroundColor:p.panelAlt,borderColor:p.line,borderRadius:p.controlRadius,opacity:disabled ? .45 : 1}]}><Text style={{color:p.ink,textAlign:'center'}}>{label}</Text></Pressable>;
  const metric=(label:string,n:number)=><View style={{gap:3}}><Text style={noteStyle}>{label}</Text><Text selectable style={[textStyle,{fontWeight:'600',writingDirection:'ltr'}]}>{fmt(n)}</Text></View>;
  return <View style={[styles.card,{backgroundColor:p.panel,borderColor:p.line,borderRadius:p.surfaceRadius}]}>
    <Text accessibilityRole="header" style={[textStyle,styles.heading]}>{t('تاریخچهٔ مصرف ۶۰ روزه','60-day traffic history')}</Text>
    <Text style={noteStyle}>{t('فقط بایت‌های ثبت‌شدهٔ موتور VPN، حتی وقتی صفحهٔ برنامه بسته است و سرویس فعال مانده. بدون آدرس مقصد، لینک ساب یا محتوای ترافیک.','Only recorded VPN-engine bytes, including when the app screen is closed and the service is alive. No destinations, subscription links or traffic content.')}</Text>
    <View style={styles.row}>
      {button(t('از تاریخ','From')+': '+(from||'—'),()=>void pick(true),!bridge||busy)}
      {button(t('تا تاریخ','To')+': '+(to||'—'),()=>void pick(false),!bridge||busy)}
    </View>
    <View style={styles.row}>
      {button(t('امروز','Today'),()=>void preset(1),!bridge||busy)}
      {button(t('۷ روز','7 days'),()=>void preset(7),!bridge||busy)}
      {button(t('۶۰ روز','60 days'),()=>void preset(60),!bridge||busy)}
    </View>
    {button(busy?t('در حال خواندن…','Loading…'):t('دریافت گزارش','Get report'),()=>void load(),!valid||busy)}
    {from&&to&&!valid&&<Text style={noteStyle}>{t('بازه باید در ۶۰ روز اخیر و تاریخ شروع قبل یا برابر پایان باشد.','Choose an inclusive range within the last 60 days.')}</Text>}
    {error&&<Text style={noteStyle}>{t('خواندن تاریخچه ناموفق بود. دوباره تلاش کن.','Could not read the history. Try again.')}</Text>}
    {!bridge&&<Text style={noteStyle}>{t('تاریخچهٔ بومی در این بیلد در دسترس نیست.','Native history is unavailable in this build.')}</Text>}
    {result&&<>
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
    <Text style={noteStyle}>{t('روزها طبق تاریخ محلی گوشی هستند؛ نمونه‌ای که از نیمه‌شب عبور کند به روز پایان نمونه تعلق دارد. ثبت روی دیسک معمولاً تا ۱۰ ثانیه تأخیر دارد. قطع ناگهانی یا موتور بدون شمارنده (IKEv2، SSH مستقل، Just DNS) ممکن است پوشش را ناقص کند. ترافیک پیش از نصب این نسخه قابل بازیابی نیست.','Days use the phone’s local date; an interval crossing midnight is attributed to its ending day. Disk writes can lag by around 10 seconds. Abrupt termination or unsupported engines (IKEv2, standalone SSH, Just DNS) can leave gaps. Traffic before this build cannot be recovered.')}</Text>
  </View>;
}
const styles=StyleSheet.create({card:{borderWidth:1,padding:14,gap:12},heading:{fontWeight:'600',fontSize:17},row:{flexDirection:'row',flexWrap:'wrap',gap:8},button:{flexGrow:1,minHeight:44,borderWidth:1,padding:9,justifyContent:'center'},daily:{borderTopWidth:1,paddingTop:8,gap:4}});
