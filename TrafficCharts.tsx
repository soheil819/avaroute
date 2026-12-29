import React from 'react';
import {formatLocale,isRtlLanguage,type AppLanguage} from './AppLanguage';
import {adminUi} from './AdminTranslations';
import {StyleSheet,View} from 'react-native';
import Svg,{Circle,Line,Path} from 'react-native-svg';
import {Text} from './AvaText';
import type {ActiveLayoutPalette} from './AvaTheme';
import {buildRatePath,spanMs,type TrafficPoint} from './TrafficHistory';

type Props={language:AppLanguage;palette:ActiveLayoutPalette};
const format=(value:number,language:AppLanguage)=>{
  const unit=Math.max(0,Math.min(4,value===0?0:Math.floor(Math.log(value)/Math.log(1024))));
  const units=language==='fa'?['بایت','کیلوبایت','مگابایت','گیگابایت','ترابایت']:['B','KB','MB','GB','TB'];
  return (value/1024**unit).toLocaleString(formatLocale(language),{maximumFractionDigits:unit?1:0})+' '+units[unit];
};
const formatRate=(value:number,language:AppLanguage)=>format(value,language)+(language==='fa'?'/ثانیه':'/s');
const clock=(time:number,language:AppLanguage)=>new Date(time).toLocaleTimeString(formatLocale(language),{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function legend(language:AppLanguage,p:ActiveLayoutPalette){
  const fa=isRtlLanguage(language);
  return <View style={[styles.legend,fa&&styles.rtl]} accessible={false}>
    <View style={[styles.key,fa&&styles.rtl]}><View style={[styles.swatch,{backgroundColor:p.accent}]} /><Text style={[styles.small,{color:p.ink}]}>{(adminUi(language,'دریافت','Received'))}</Text></View>
    <View style={[styles.key,fa&&styles.rtl]}><View style={[styles.swatch,{borderTopWidth:3,borderStyle:'dashed',borderColor:p.ink}]} /><Text style={[styles.small,{color:p.ink}]}>{(adminUi(language,'ارسال','Sent'))}</Text></View>
  </View>;
}

export const TrafficRateChart=React.memo(function TrafficRateChart({language,palette:p,points}:{points:readonly TrafficPoint[]}&Props) {
  const fa=isRtlLanguage(language);
  const last=points[points.length-1];
  const title=(adminUi(language,'نمودار نرخ دریافت و ارسال','Live download and upload'));
  const unit=(adminUi(language,'حداکثر ۵ دقیقهٔ اخیر','Up to the last 5 minutes'));
  const max=Math.max(1,...points.flatMap(x=>[x.rx??0,x.tx??0]));
  const magnitude=2**Math.ceil(Math.log2(max));
  const scale=Number.isFinite(magnitude)?magnitude:max;
  const to=last?.at??0;
  const from=Math.max(to-spanMs,Math.min(points[0]?.at??to,to-15_000));
  const latest=last
    ? ((adminUi(language,'دریافت','Received')+' '))+(last.rx===null?'—':formatRate(last.rx,language))+' · '+((adminUi(language,'ارسال','Sent')+' '))+(last.tx===null?'—':formatRate(last.tx,language))
    : ((adminUi(language,'نمونه‌ای از سرعت سرور نرسیده.','No server rates received yet.')));
  return <View style={[styles.chartCard,{backgroundColor:p.panelAlt,borderColor:p.line,borderRadius:p.surfaceRadius}]}>
    <Text accessibilityRole="header" style={[styles.title,fa&&styles.rtlText,{color:p.ink}]}>{title}</Text>
    {legend(language,p)}
    {!last ? <Text style={[styles.small,fa&&styles.rtlText,{color:p.muted}]}>{latest}</Text> : <>
      <View style={styles.axis}><Text style={[styles.small,{color:p.muted}]}>{formatRate(scale,language)}</Text><Text style={[styles.small,{color:p.muted}]}>{unit}</Text></View>
      <View accessible accessibilityLabel={title+(fa?'؛ ':'; ')+latest} style={styles.svg}>
        <Svg width="100%" height="100%" viewBox="0 0 320 108" preserveAspectRatio="none" accessible={false}>
          {[12,53,94].map(y=><Line key={y} x1={10} x2={310} y1={y} y2={y} stroke={p.muted} strokeOpacity={y===94?.6:.29} strokeWidth={1}/>)}
          <Path d={buildRatePath(points,'rx',from,to,scale)} fill="none" stroke={p.accent} strokeWidth={2.25} strokeLinejoin="round" />
          <Path d={buildRatePath(points,'tx',from,to,scale)} fill="none" stroke={p.ink} strokeWidth={1.8} strokeDasharray="5 4" strokeLinejoin="round" />
          {last.rx!==null&&<Circle cx={310} cy={94-82*last.rx/scale} r={3.5} fill={p.accent}/>}
          {last.tx!==null&&<Circle cx={310} cy={94-82*last.tx/scale} r={2.5} fill={p.ink}/>}
        </Svg>
      </View>
      <View style={styles.axis}><Text style={[styles.small,{color:p.muted}]}>{points.length>1?clock(from,language):'—'}</Text><Text style={[styles.small,{color:p.muted}]}>{clock(to,language)}</Text></View>
      {points.length<2&&<Text style={[styles.small,fa&&styles.rtlText,{color:p.muted}]}>{(adminUi(language,'با رسیدن نمونهٔ بعدی خط نمودار شکل می‌گیره.','The line appears after another sample.'))}</Text>}
    </>}
  </View>;
});

export function TrafficVolumeChart({language,palette:p,buckets}:{buckets:{label:string;rx:number;tx:number}[]}&Props){
  const fa=isRtlLanguage(language);
  if(!buckets.length)return null;
  const scale=Math.max(1,...buckets.map(b=>b.rx+b.tx));
  const title=(adminUi(language,'حجم تجمعی تونل و فوروارد','Tunnel and forward counters'));
  return <View style={[styles.chartCard,{backgroundColor:p.panelAlt,borderColor:p.line,borderRadius:p.surfaceRadius}]}>
    <Text accessibilityRole="header" style={[styles.title,fa&&styles.rtlText,{color:p.ink}]}>{title}</Text>
    {legend(language,p)}
    {buckets.map(b=><View key={b.label} style={styles.volumeGroup}>
      <View style={[styles.axis,fa&&styles.rtl]}>
        <Text style={[styles.small,{color:p.ink}]}>{b.label}</Text>
        <Text style={[styles.small,{color:p.muted,writingDirection:'ltr'}]}>↓ {format(b.rx,language)} · ↑ {format(b.tx,language)}</Text>
      </View>
      <View accessible accessibilityLabel={b.label+(fa?'؛ ':'; ')+((adminUi(language,'دریافت','Received')+' '))+format(b.rx,language)+' · '+((adminUi(language,'ارسال','Sent')+' '))+format(b.tx,language)}
        style={[styles.bar,{backgroundColor:p.line}]}>
        <View style={{width:`${b.rx/scale*100}%`,height:'100%',backgroundColor:p.accent}} />
        <View style={{width:`${b.tx/scale*100}%`,height:'100%',backgroundColor:p.ink}} />
      </View>
    </View>)}
    <Text style={[styles.small,fa&&styles.rtlText,{color:p.muted}]}>{(adminUi(language,'این دو ممکنه بخشی از یک ترافیک رو بشمارن.','These counters can overlap.'))}</Text>
  </View>;
}
const styles=StyleSheet.create({
  chartCard:{marginTop:8,marginBottom:8,padding:16,borderWidth:1,gap:10},
  title:{fontSize:15,lineHeight:22,fontWeight:'600'},
  rtl:{direction:'ltr',flexDirection:'row-reverse'},
  rtlText:{textAlign:'right',writingDirection:'rtl'},
  small:{fontSize:12,lineHeight:19,fontVariant:['tabular-nums']},
  legend:{flexDirection:'row',gap:16,flexWrap:'wrap'},
  key:{flexDirection:'row',gap:6,alignItems:'center'},
  swatch:{width:16,height:3,borderRadius:2},
  axis:{flexDirection:'row',direction:'ltr',justifyContent:'space-between',gap:8,flexWrap:'wrap'},
  svg:{height:104,width:'100%'},
  volumeGroup:{gap:6},
  bar:{height:8,borderRadius:4,overflow:'hidden',flexDirection:'row',direction:'ltr'},
});
