import React from 'react';
import {ActivityIndicator,AppState,StyleSheet,useWindowDimensions,View} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import {resolveCardSurface, type ActiveLayoutPalette} from './AvaTheme';
import type {AppLanguage} from './AppLanguage';
import {formatLocale,isRtlLanguage} from './AppLanguage';
import {Text} from './AvaText';
import {ordinarySubscriptionUsage} from './OrdinarySubscriptionUsage';
import {hwidErrorMessage,type HwidError} from './AvaHwidErrors';
import {isAvaIssuedLink,queryAvaAccount,remainingAvaAccount,type AvaAccount} from './AvaServiceAccount';

const art={
  service:'M12 2.8 20 6v5.5c0 3.9-2.7 7.3-8 9.7-5.3-2.4-8-5.8-8-9.7V6L12 2.8ZM8.5 12l2.4 2.4 4.7-4.9',
  time:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  data:'M4 7c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3Zm0 0v5c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5',
};
type Copy = [name:string,time:string,data:string,days:string,expired:string,noExpiry:string,unlimited:string,unknown:string,looking:string,outdated:string,unavailable:string,active:string,disabled:string,limited:string,onHold:string];
const copy:Record<AppLanguage,Copy>={
  en:['Ava Service','Time left','Data left','days','Expired','No expiry','Unlimited','Unknown','Checking subscription…','Last known values','Subscription info unavailable','Active','Disabled','Limited','On hold'],
  fa:['سرویس Ava','زمان باقی‌مانده','حجم باقی‌مانده','روز','منقضی شده','بدون انقضا','نامحدود','نامشخص','در حال دریافت اطلاعات…','آخرین اطلاعات دریافت‌شده','اطلاعات در دسترس نیست','فعال','غیرفعال','محدود','در انتظار'],
  tr:['Ava Hizmeti','Kalan süre','Kalan veri','gün','Süresi doldu','Süresiz','Sınırsız','Bilinmiyor','Abonelik kontrol ediliyor…','Son bilinen değerler','Abonelik bilgisi alınamadı','Etkin','Devre dışı','Sınırlı','Beklemede'],
  lrc:['سرویس Ava','وَختِ مونده','حجمِ مونده','روز','وَختش تموم بیه','بی تاریخ','بی‌محدودیت','نامعلوم','داره اطلاعات می‌گیره…','آخرین اطلاعات','اطلاعات در دسترس نیه','فعال','غیرفعال','محدود','چشم‌به‌راه'],
  ckb:['خزمەتی Ava','کاتی ماوە','حەجمی ماوە','ڕۆژ','بەسەرچووە','بێ بەسەرچوون','بێ سنوور','نادیار','زانیاری وەردەگیرێت…','دوا زانیاریی بەردەست','زانیاری بەردەست نییە','چالاک','ناچالاک','سنووردار','چاوەڕوان'],
  ru:['Сервис Ava','Осталось времени','Осталось трафика','дн.','Истёк','Без срока','Безлимитно','Неизвестно','Проверяем подписку…','Последние известные данные','Данные подписки недоступны','Активна','Отключена','Ограничена','В ожидании'],
  'zh-Hans':['Ava 服务','剩余时间','剩余流量','天','已过期','永不过期','不限量','未知','正在检查订阅…','上次获取的信息','无法获取订阅信息','正常','已停用','受限','等待中'],
};

export default function AvaAccountStrip({url,language,palette,ordinary,translucent=true,enabled=true,inset=true}:{
  url:string;language:AppLanguage;palette:ActiveLayoutPalette;ordinary?:{header:string|null;checking:boolean;failed:boolean;checkedAt?:number|null;hwidError?:HwidError|null};translucent?:boolean;enabled?:boolean;inset?:boolean;
}){
  const [snapshot,setSnapshot]=React.useState<{key:string;account:AvaAccount|null;failed:boolean;checkedAt:number|null}|null>(null);
  const {width,fontScale,height}=useWindowDimensions();
  const readOnly=ordinary!==undefined;
  React.useEffect(()=>{
    if(!enabled||readOnly||!isAvaIssuedLink(url))return;
    let live=true,busy=false;
    const refresh=async()=>{
      if(!live||busy||AppState.currentState!=='active')return;
      busy=true;
      try{
        const account=await queryAvaAccount(url);
        if(live)setSnapshot({key:url,account,failed:false,checkedAt:Date.now()});
      }catch{
        if(live)setSnapshot(prior=>({key:url,account:prior?.key===url?prior.account:null,failed:true,checkedAt:prior?.key===url?prior.checkedAt:null}));
      }finally{busy=false;}
    };
    void refresh();
    const timer=setInterval(()=>void refresh(),60000);
    const watcher=AppState.addEventListener('change',state=>{if(state==='active')void refresh();});
    return()=>{live=false;clearInterval(timer);watcher.remove();};
  },[url,readOnly,enabled]);
  const m=!readOnly&&snapshot?.key===url?snapshot:null;
  const account=ordinary?(ordinary.header===null?null:ordinarySubscriptionUsage(ordinary.header)):m?.account;
  const failed=ordinary?.failed??m?.failed??false;
  const checkedAt=readOnly?ordinary?.checkedAt:m?.checkedAt;
  const [now,setNow]=React.useState(()=>Date.now());
  React.useEffect(()=>{
    if(!enabled)return;
    const tick=()=>{if(AppState.currentState==='active')setNow(Date.now());};
    tick();const timer=setInterval(tick,30_000);
    const watcher=AppState.addEventListener('change',s=>{if(s==='active')tick();});
    return()=>{clearInterval(timer);watcher.remove();};
  },[enabled]);
  const checking=ordinary?.checking??(!account&&!failed);
  const rtl=isRtlLanguage(language);
  const align=rtl?'right':'left';
  const row=rtl?'row-reverse':'row';
  const compact=height<420;
  const stacked=!compact&&width/fontScale<320;
  const frameInset=inset?width<=375?16:20:0;
  const cardSurface=resolveCardSurface(palette,{translucent});
  const metricSurface=resolveCardSurface(palette,{translucent,alt:true});
  const [name,time,data,dayUnit,expired,noExpiry,unlimited,unknown,looking,outdated,unavailable,active,disabled,limited,onHold]=copy[language];
  const subscriptionTitle:Record<AppLanguage,string>={en:'Subscription',fa:'اشتراک',tr:'Abonelik',lrc:'اشتراک',ckb:'ئابوونە',ru:'Подписка','zh-Hans':'订阅'};
  const format=(n:number)=>new Intl.NumberFormat(formatLocale(language),{maximumFractionDigits:2}).format(n);
  const remaining=account?remainingAvaAccount(account,now):null;
  const timeUnits:Record<AppLanguage,[string,string,string]>={en:['h','min','Updated'],fa:['ساعت','دقیقه','آخرین بروزرسانی'],tr:['sa','dk','Güncellendi'],lrc:['ساعت','دقیقه','آخرین بروزرسانی'],ckb:['کاتژمێر','خولەک','نوێکرایەوە'],ru:['ч.','мин.','Обновлено'],'zh-Hans':['小时','分钟','已更新']};
  const [hourUnit,minuteUnit,updatedLabel]=timeUnits[language];
  const days=account?.first_connection_days!=null?format(account.first_connection_days)+' '+dayUnit:
    !remaining||remaining.days===null?(account?.expires_at||account?.expiry_unlimited===false?unknown:noExpiry):
    remaining.days===0?expired:
    remaining.minutes!==null&&remaining.minutes<1440?[
      Math.floor(remaining.minutes/60)>0?format(Math.floor(remaining.minutes/60))+' '+hourUnit:'',
      remaining.minutes%60>0?format(remaining.minutes%60)+' '+minuteUnit:''
    ].filter(Boolean).join(' '):
    [format(Math.floor((remaining.minutes??remaining.days*1440)/1440))+' '+dayUnit,Math.floor(((remaining.minutes??0)%1440)/60)>0?format(Math.floor(((remaining.minutes??0)%1440)/60))+' '+hourUnit:''].filter(Boolean).join(' ');
  const bytes=!remaining?'':remaining.unlimited?unlimited:remaining.bytes===null?unknown:
    remaining.bytes>=1073741824?format(remaining.bytes/1073741824)+' GB':format(remaining.bytes/1048576)+' MB';
  const status=account?({active,disabled,limited,expired,on_hold:onHold} as Record<string,string>)[account.status]||unknown:'';
  const attention=account?.status==='disabled'||account?.status==='expired'||account?.status==='limited';
  const statusColor=failed?palette.muted:attention?palette.danger:account?.status==='active'?palette.success:palette.muted;
  const quota=account?.limit_bytes;
  const ratio=typeof remaining?.bytes==='number'&&typeof quota==='number'&&quota>0?
    Math.min(1,Math.max(0,remaining.bytes/quota)):null;

  const icon=(kind:keyof typeof art,color:string,size:number)=>
    <Svg accessible={false} width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={art[kind]} stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"/>
    </Svg>;
  const metric=(kind:'time'|'data',label:string,value:string,valueColor:string)=>
    <View accessible accessibilityLabel={label+': '+value}
      style={[styles.metric,{backgroundColor:metricSurface.backgroundColor,borderColor:metricSurface.borderColor,
        borderRadius:Math.max(8,palette.surfaceRadius-6),flexDirection:row},stacked&&styles.stackedMetric]}>
      {icon(kind,valueColor,17)}
      <View style={styles.metricText}>
        <Text style={[styles.label,{color:palette.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{label}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8} style={[styles.value,{color:valueColor,textAlign:align,writingDirection:kind==='data'&&/\b(?:GB|MB)\b/.test(value)?'ltr':rtl?'rtl':'ltr'}]}>{value}</Text>
        {kind==='data'&&ratio!==null&&!compact&&<View importantForAccessibility="no"
          style={[styles.track,{backgroundColor:palette.line,alignItems:rtl?'flex-end':'flex-start'}]}>
          <View style={[styles.fill,{backgroundColor:ratio<=0.1?palette.danger:palette.accent,width:`${Math.max(ratio>0?3:0,ratio*100)}%`}]}/>
        </View>}
      </View>
    </View>;
  return <View style={[styles.frame,!inset?styles.frameFlush:{paddingHorizontal:frameInset}]} testID={readOnly?"ordinary-subscription-card":"ava-account-card"}>
    <View style={[styles.card,{backgroundColor:cardSurface.backgroundColor,borderColor:cardSurface.borderColor,borderRadius:palette.surfaceRadius},compact&&styles.compactCard]}>
      {!!cardSurface.topHighlight&&<View pointerEvents="none" style={[styles.glassHighlight,{backgroundColor:cardSurface.topHighlight}]}/>}
      <View style={[styles.header,{flexDirection:row}]}>
        <View style={[styles.titleRow,{flexDirection:row}]}>
          <View style={[styles.serviceIcon,{backgroundColor:palette.accentSoft}]}>{icon('service',palette.accent,18)}</View>
          <Text accessibilityRole="header" style={[styles.title,{color:palette.ink,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{readOnly?subscriptionTitle[language]:name}</Text>
        </View>
        {(failed||(!readOnly&&account))&&<View style={[styles.status,{flexDirection:row,backgroundColor:attention&&!failed?palette.dangerSoft:metricSurface.backgroundColor,borderColor:attention&&!failed?palette.danger:metricSurface.borderColor}]}>
          <View style={[styles.dot,{backgroundColor:statusColor}]}/>
          <Text style={[styles.statusText,{color:statusColor,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{failed?(account?outdated:unavailable):status}</Text>
        </View>}
      </View>
      {account&&<View style={[styles.metrics,{flexDirection:stacked?'column':row}]}>
        {metric('time',time,days,remaining?.days===0?palette.danger:palette.ink)}
        {metric('data',data,bytes,ratio===0?palette.danger:palette.accent)}
      </View>}
      {!!ordinary?.hwidError&&<Text accessibilityLiveRegion="polite" style={[styles.label,{color:palette.danger,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>{hwidErrorMessage(ordinary.hwidError,language)}</Text>}
      {/* Keep the footer mounted with one reserved line. Adding a second busy row
          moves the dashboard underneath the card during every background refresh. */}
      <View testID="subscription-refresh-footer" style={[styles.refreshFooter,{flexDirection:row}]} accessibilityLiveRegion="polite">
        <Text testID="subscription-refresh-label" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8}
          style={[styles.label,styles.refreshLabel,{color:palette.muted,textAlign:align,writingDirection:rtl?'rtl':'ltr'}]}>
          {checkedAt?`${updatedLabel}: ${new Date(checkedAt).toLocaleTimeString(formatLocale(language),{hour:'2-digit',minute:'2-digit'})}`:checking?looking:failed?unavailable:updatedLabel+': —'}
        </Text>
        <View style={styles.refreshIndicatorSlot} accessibilityLabel={checking?looking:undefined} accessible={checking}>
          <ActivityIndicator size="small" color={palette.accent} animating={checking} hidesWhenStopped style={{opacity:checking?1:0}}/>
        </View>
      </View>
    </View>
  </View>;
}
const styles=StyleSheet.create({
  frame:{width:'100%',maxWidth:540,alignSelf:'center',paddingHorizontal:16,paddingTop:8,paddingBottom:8},
  frameFlush:{paddingHorizontal:0,paddingTop:0,paddingBottom:0},
  card:{direction:'ltr',gap:12,paddingHorizontal:16,paddingVertical:12,borderWidth:1,overflow:'hidden'},
  glassHighlight:{position:'absolute',top:0,left:0,right:0,height:1},
  compactCard:{gap:8,padding:8},
  header:{alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'},
  titleRow:{flexShrink:1,alignItems:'center',gap:8},
  serviceIcon:{alignItems:'center',justifyContent:'center',width:32,height:32,borderRadius:10},
  title:{fontSize:14.5,lineHeight:21,fontWeight:'600',flexShrink:1},
  status:{flexShrink:1,maxWidth:'100%',alignItems:'center',gap:6,borderWidth:1,borderRadius:10,paddingHorizontal:8,paddingVertical:4},
  dot:{width:6,height:6,borderRadius:3},
  statusText:{fontSize:12,lineHeight:16,fontWeight:'600',flexShrink:1},
  refreshFooter:{alignItems:'center',gap:8,minHeight:24},
  refreshLabel:{flex:1,minWidth:0,fontVariant:['tabular-nums']},
  refreshIndicatorSlot:{width:24,height:24,alignItems:'center',justifyContent:'center'},
  metrics:{gap:8},
  metric:{flex:1,minWidth:0,gap:8,paddingHorizontal:12,paddingVertical:10,alignItems:'flex-start',borderWidth:StyleSheet.hairlineWidth},
  stackedMetric:{flex:0},
  metricText:{flex:1,minWidth:0,gap:2},
  label:{fontSize:12,lineHeight:18},
  value:{fontSize:16,lineHeight:22,fontWeight:'600',fontVariant:['tabular-nums']},
  track:{height:4,borderRadius:2,marginTop:4,overflow:'hidden'},
  fill:{height:'100%',borderRadius:2},
});
