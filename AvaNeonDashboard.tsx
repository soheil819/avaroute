import React from 'react';
import {Pressable,StyleSheet,Switch,View,useWindowDimensions} from 'react-native';
import Svg,{Circle,Defs,LinearGradient,Path,RadialGradient,Rect,Stop} from 'react-native-svg';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import AvaConnectionOrb from './AvaConnectionOrb';
import {Text} from './AvaText';
import {MutedCountryFlag} from './AvaHomeMap';
import type {Rate} from './VpnHomeDesign';
import type {ActiveLayoutPalette} from './AvaTheme';

type Props={
  palette:ActiveLayoutPalette;rtl:boolean;status:string;meta:string;metaCountry?:string|null;serverLabel:string;serverName:string;
  protocolLabel?:string;failed?:boolean;latencyPending?:boolean;opaqueFallback?:boolean;
  connected:boolean;connecting:boolean;located:boolean;blocked:boolean;powerLabel:string;pickLabel:string;
  onPower:()=>void;onChoose?:()=>void;onEdit?:()=>void;editLabel?:string;onProbe?:()=>void;probeLabel:string;
  downLabel:string;upLabel:string;history:Rate[];locale:string;topInset?:number;viewportHeight?:number;
};
export function dashboardColors(p:ActiveLayoutPalette,opaqueFallback=false){
  const hv=p.homeVisual;
  const useOpaqueGlass=Boolean(p.isGlass&&p.glass&&opaqueFallback);
  return {
    bg:hv.dashboardBg,
    shade:hv.dashboardShade,
    mint:hv.connectedColor,
    cyan:hv.connectingColor,
    iris:hv.uploadColor,
    danger:hv.failedColor,
    ink:p.ink,
    sub:p.muted,
    graphGrid:hv.gridStroke,
    statsBorder:useOpaqueGlass?p.glass!.opaqueBorder:hv.cardBorder,
    statsSurface:useOpaqueGlass?p.glass!.opaqueCard:hv.cardSurface,
    serverBorder:useOpaqueGlass?p.glass!.opaqueBorder:hv.cardBorder,
    serverSurface:useOpaqueGlass?p.glass!.opaqueCardAlt:hv.serverSurface,
    glassHighlight:p.isGlass&&p.glass&&!opaqueFallback?p.glass.highlight:undefined,
    trackOff:hv.trackOff,
    trackOn:hv.trackOn,
    upPoint:hv.upPoint,
    downPoint:hv.downPoint,
    sharedPoint:hv.sharedPoint,
    metaSurface:useOpaqueGlass?p.glass!.opaqueCardAlt:hv.metaSurface,
    badgeSurface:hv.badgeSurface,
  };
}
export function formatDashboardRate(bytesPerSec:number|undefined,locale:string):{value:string;unit:string}{
  if(bytesPerSec===undefined||!Number.isFinite(bytesPerSec))return {value:'—',unit:'Mbps'};
  const bits=Math.max(0,bytesPerSec)*8;
  if(bits===0)return {value:(0).toLocaleString(locale,{minimumFractionDigits:1,maximumFractionDigits:1}),unit:'Mbps'};
  if(bits<1e6){
    const kbps=bits/1e3;
    return {value:kbps.toLocaleString(locale,{maximumFractionDigits:kbps>=100?0:1}),unit:'Kbps'};
  }
  if(bits<1e9){
    const mbps=bits/1e6;
    return {value:mbps.toLocaleString(locale,{maximumFractionDigits:mbps>=100?0:mbps>=10?1:2}),unit:'Mbps'};
  }
  return {value:(bits/1e9).toLocaleString(locale,{maximumFractionDigits:2}),unit:'Gbps'};
}
function trafficPath(values:Rate[],key:'down'|'up',max:number){
  const points=values.map((entry,i)=>({
    x:4+i*154/Math.max(1,values.length-1),
    y:41-34*Math.max(0,Number.isFinite(entry[key])?entry[key]:0)/max,
  }));
  const last=points[points.length-1];
  if(points.length<2)return {line:'',area:'',last};
  const coord=(x:number,y:number)=>x.toFixed(2)+' '+y.toFixed(2);
  // Horizontal endpoint handles give a soft curve without inventing peaks between samples.
  const line=points.slice(1).reduce((d,point,i)=>{
    const from=points[i],reach=(point.x-from.x)*.34;
    return d+' C'+coord(from.x+reach,from.y)+' '+coord(point.x-reach,point.y)+' '+coord(point.x,point.y);
  },'M'+coord(points[0].x,points[0].y));
  return {line,area:line+' L158 43H4Z',last};
}
export function neonTrafficPaths(history:Rate[]){
  const values=history.slice(-32);
  const known=values.flatMap(({up,down})=>[up,down]).filter(Number.isFinite);
  const max=Math.max(1,...known);
  return {down:trafficPath(values,'down',max),up:trafficPath(values,'up',max)};
}

export default function AvaNeonDashboard(o:Props){
  const {height,width,fontScale}=useWindowDimensions();
  const safe=useSafeAreaInsets();
  const landscape=width>height;
  const narrow=width<=375;
  const available=(o.viewportHeight||height-safe.top-safe.bottom-64)-(o.topInset||0)-10;
  const compact=available<560;
  const minHeight=Math.max(landscape?375:355,available);
  // Reserve space for the heading, footer and scaled text before sizing the globe.
  // Very short screens and large accessibility text can still scroll.
  const diameterLimit=Math.max(112,available-(compact?270:296)*Math.max(1,fontScale));
  const direction=o.rtl?'row-reverse':'row';
  const stackTraffic=fontScale>1.2||width<340||(narrow&&fontScale>1.08);
  const recent=o.history[o.history.length-1];
  const {down,up}=neonTrafficPaths(o.history);
  const peakBytes=o.history.slice(-32).reduce((peak,entry)=>{
    const d=Number.isFinite(entry.down)?entry.down:0;
    const u=Number.isFinite(entry.up)?entry.up:0;
    return Math.max(peak,d,u);
  },0);
  const peakFormatted=peakBytes>0&&down.line?formatDashboardRate(peakBytes,o.locale):null;
  const dark=o.palette.isDark??o.palette.isNeon;
  const colors=dashboardColors(o.palette,!!o.opaqueFallback);
  const failed=!!o.failed&&!o.connected&&!o.connecting;
  const textColor=o.connected?colors.mint:o.connecting?colors.cyan:failed?colors.danger:colors.ink;
  const dotColor=o.connected?colors.mint:o.connecting?colors.cyan:failed?colors.danger:colors.sub;
  const metrics=(['down','up'] as const).map(key=>{
    const name=key==='down'?o.downLabel:o.upLabel;
    const formatted=!o.connected&&!o.connecting
      ? formatDashboardRate(0,o.locale)
      : formatDashboardRate(recent?.[key],o.locale);
    const tint=key==='down'?colors.mint:colors.iris;
    return <View key={key} accessible accessibilityLabel={name+': '+formatted.value+(formatted.value!=='—'?' '+formatted.unit:'')}
      style={[styles.metric,{flexDirection:direction}]}>
      <Text importantForAccessibility="no" style={[styles.arrow,{color:tint}]}>{key==='down'?'↓':'↑'}</Text>
      <View style={styles.metricReadout}>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.75} style={[styles.speed,{color:colors.ink}]}>{formatted.value}</Text>
        <Text numberOfLines={1} style={[styles.unit,{color:colors.sub}]}>{formatted.unit}</Text>
      </View>
    </View>;
  });
  const meta=<View style={[styles.metaRow,{flexDirection:direction,backgroundColor:colors.metaSurface,borderColor:o.onProbe?colors.cyan:colors.statsBorder,borderWidth:o.onProbe?1:StyleSheet.hairlineWidth}]}>
    <MutedCountryFlag country={o.metaCountry}/>
    <Text numberOfLines={2} style={[styles.meta,{color:dark?colors.ink:colors.sub,writingDirection:o.rtl?'rtl':'ltr'}]}>{o.meta}</Text>
    {!!o.onProbe&&<Svg accessible={false} width={13} height={13} viewBox="0 0 24 24">
      <Path d="M20 12a8 8 0 1 1-2.1-5.4L21 10m0-5v5h-5" fill="none" stroke={o.latencyPending?colors.sub:colors.cyan} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"/>
    </Svg>}
  </View>;
  return <View testID="ava-neon-dashboard" style={[styles.frame,{minHeight},narrow&&styles.frameNarrow,o.topInset?styles.frameWithPrelude:null,(landscape||compact)&&styles.landscape]}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%"><Defs><RadialGradient id="neonDashboardShade" cx="50%" cy="43%" rx="64%" ry="58%">
        <Stop offset="0" stopColor={colors.shade} stopOpacity={dark ? .20 : .12}/><Stop offset=".7" stopColor={colors.bg} stopOpacity={.04}/>
        <Stop offset="1" stopColor={colors.bg} stopOpacity={.30}/>
      </RadialGradient></Defs><Rect width="100%" height="100%" fill="url(#neonDashboardShade)"/></Svg>
    </View>
    <View testID="ava-neon-status" style={styles.header}>
      <View style={[styles.statusRow,{flexDirection:direction}]}>
        <View importantForAccessibility="no" style={[styles.dot,{backgroundColor:dotColor},
          !o.connected&&!o.connecting&&!failed&&styles.dotIdle]}/>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite"
          style={[styles.status,compact&&styles.statusCompact,{color:textColor,writingDirection:o.rtl?'rtl':'ltr'}]}>{o.status}</Text>
      </View>
      <View style={styles.metaSlot}>
        {!!o.meta&&(o.onProbe?<Pressable accessibilityRole="button" accessibilityLabel={o.probeLabel} accessibilityState={{busy:!!o.latencyPending}} onPress={o.onProbe}
          hitSlop={8} style={({pressed})=>[styles.metaPressable,pressed&&styles.pressedFeedback]}>
          {meta}
        </Pressable>:meta)}
      </View>
    </View>
    <View style={styles.orb}>
      <AvaConnectionOrb palette={o.palette} connected={o.connected} connecting={o.connecting} failed={failed} located={o.located}
        disabled={o.blocked} label={o.powerLabel} onPress={o.onPower} referenceSize compact={compact} diameterLimit={diameterLimit}/>
    </View>
    <View testID="ava-neon-bottom" style={styles.footer}>
      <View testID="ava-neon-traffic" style={[styles.stats,{flexDirection:stackTraffic?'column':direction,alignItems:stackTraffic?'stretch':'center',borderColor:colors.statsBorder,backgroundColor:colors.statsSurface}]}>
        {!!colors.glassHighlight&&<View pointerEvents="none" style={[styles.glassHighlight,{backgroundColor:colors.glassHighlight}]}/>}
        <View style={[styles.speedList,stackTraffic&&styles.speedListStacked,{flexDirection:stackTraffic?direction:'column'}]}>{metrics}</View>
        <View style={[styles.chart,stackTraffic&&styles.chartStacked]} importantForAccessibility="no-hide-descendants" pointerEvents="none">
          {peakFormatted&&<Text numberOfLines={1} style={[styles.peakLabel,{color:colors.sub,textAlign:o.rtl?'left':'right'}]}>
            {peakFormatted.value+' '+peakFormatted.unit}
          </Text>}
          <Svg width="100%" height={45} viewBox="0 0 164 46" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="neonDownFill" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0" stopColor={colors.mint} stopOpacity={dark?.14:.10}/><Stop offset="1" stopColor={colors.mint} stopOpacity={0}/>
              </LinearGradient>
              <LinearGradient id="neonUpFill" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0" stopColor={colors.iris} stopOpacity={dark?.12:.09}/><Stop offset="1" stopColor={colors.iris} stopOpacity={0}/>
              </LinearGradient>
            </Defs>
            <Path d="M4 13H158 M4 27H158 M4 41H158" stroke={colors.graphGrid} strokeOpacity={dark ? .14 : .20} strokeWidth={.8} fill="none"/>
            {down.line&&down.last&&up.last
              ? <GraphedTraffic down={down} up={up} colors={colors} isNeon={dark}/>
              : <Path d="M4 41H158" stroke={o.connected?colors.mint:colors.graphGrid} strokeOpacity={o.connected?.45:.32} strokeWidth={1.1} strokeDasharray="3 4" fill="none"/>}
          </Svg>
        </View>
      </View>
      <View testID="ava-neon-server-card" style={[styles.serverCard,{flexDirection:direction,borderColor:colors.serverBorder,backgroundColor:colors.serverSurface}]}>
        {!!colors.glassHighlight&&<View pointerEvents="none" style={[styles.glassHighlight,{backgroundColor:colors.glassHighlight}]}/>}
        <Pressable testID="ava-neon-choose-config" disabled={!o.onChoose&&!o.onEdit} onPress={o.onChoose} onLongPress={o.onEdit}
          accessibilityActions={o.onEdit?[{name:"longpress",label:o.editLabel}]:undefined} onAccessibilityAction={event=>{if(event.nativeEvent.actionName==="longpress")o.onEdit?.();}}
          accessibilityRole="button" accessibilityLabel={o.pickLabel+': '+o.serverName}
          style={({pressed})=>[styles.serverText,{flexDirection:direction},pressed&&(o.onChoose||o.onEdit)&&styles.pressedFeedback]}>
          <View style={styles.serverCopy}>
            <View style={[styles.serverMetaRow,{flexDirection:direction}]}>
              <Text style={[styles.serverLabel,{textAlign:o.rtl?'right':'left',writingDirection:o.rtl?'rtl':'ltr',color:colors.sub}]}>{o.serverLabel}</Text>
              {!!o.protocolLabel&&<View style={[styles.protocolBadge,{backgroundColor:colors.badgeSurface,borderColor:colors.statsBorder}]}>
                <Text numberOfLines={1} style={[styles.protocolBadgeText,{color:o.connected?colors.mint:colors.sub}]}>{o.protocolLabel}</Text>
              </View>}
            </View>
            <Text numberOfLines={fontScale>1.2?3:2} style={[styles.serverName,{textAlign:o.rtl?'right':'left',writingDirection:'auto',color:colors.ink}]}>{o.serverName}</Text>
          </View>
          {!!o.onChoose&&<Text importantForAccessibility="no" style={[styles.chevron,{color:colors.sub}]}>{o.rtl?'‹':'›'}</Text>}
        </Pressable>
        <View style={styles.switchWrap}>
          <Switch testID="ava-neon-power-toggle" accessibilityLabel={o.powerLabel}
            value={o.connected} onValueChange={o.onPower} disabled={o.blocked}
            trackColor={{false:colors.trackOff,true:colors.trackOn}} thumbColor={o.connected?colors.mint:colors.sub}/>
        </View>
      </View>
    </View>
  </View>;
}

function GraphedTraffic({down,up,colors,isNeon}:ReturnType<typeof neonTrafficPaths>&{colors:ReturnType<typeof dashboardColors>;isNeon:boolean}){
  const together=Math.abs(down.last.y-up.last.y)<3;
  return <>
    <Path d={down.area} fill="url(#neonDownFill)"/>
    <Path d={up.area} fill="url(#neonUpFill)"/>
    {isNeon&&<Path d={down.line} stroke={colors.mint} strokeOpacity={.08} strokeWidth={2.8} fill="none" strokeLinecap="round"/>}
    <Path d={up.line} stroke={colors.iris} strokeWidth={1.6} fill="none" strokeLinecap="round"/>
    <Path d={down.line} stroke={colors.mint} strokeWidth={1.8} fill="none" strokeLinecap="round"/>
    {!together&&<Circle cx={up.last.x} cy={up.last.y} r={2.2} fill={colors.upPoint}/>}
    <Circle cx={down.last.x} cy={down.last.y} r={2.4} fill={together?colors.sharedPoint:colors.downPoint}/>
  </>;
}

const styles=StyleSheet.create({
  frame:{width:'100%',maxWidth:540,alignSelf:'center',paddingHorizontal:20,paddingTop:20,paddingBottom:16,justifyContent:'space-between'},
  frameNarrow:{paddingHorizontal:16},
  frameWithPrelude:{paddingTop:12},
  landscape:{paddingTop:12,paddingBottom:12},
  header:{width:'100%',flexShrink:0,alignItems:'center',gap:6,minHeight:68},
  statusRow:{direction:'ltr',alignItems:'center',justifyContent:'center',gap:8,maxWidth:'100%'},
  status:{fontSize:21,lineHeight:30,fontWeight:'600',textAlign:'center',flexShrink:1},
  statusCompact:{fontSize:19,lineHeight:27},
  metaSlot:{minHeight:32,justifyContent:'center',alignItems:'center',maxWidth:'100%'},
  metaPressable:{minHeight:44,justifyContent:'center',alignItems:'center'},
  metaRow:{direction:'ltr',alignItems:'center',justifyContent:'center',gap:6,maxWidth:'100%',paddingHorizontal:12,paddingVertical:6,borderRadius:12},
  meta:{flexShrink:1,fontSize:12.5,lineHeight:19,fontWeight:'500',textAlign:'center'},
  dot:{width:8,height:8,borderRadius:4},
  dotIdle:{opacity:.72},
  orb:{flexGrow:1,flexShrink:1,minHeight:112,justifyContent:'center',alignItems:'center',paddingVertical:8},
  footer:{width:'100%',flexShrink:0,gap:10},
  glassHighlight:{position:'absolute',top:0,left:0,right:0,height:1},
  stats:{direction:'ltr',justifyContent:'space-between',gap:12,paddingHorizontal:16,paddingVertical:12,minHeight:64,borderRadius:18,borderWidth:1,overflow:'hidden'},
  speedList:{gap:4,minWidth:104,flexShrink:0},
  speedListStacked:{justifyContent:'space-between',flexWrap:'wrap',gap:12,minWidth:0,width:'100%'},
  metric:{direction:'ltr',gap:6,alignItems:'center',flexShrink:1,minWidth:0},
  metricReadout:{direction:'ltr',flexDirection:'row',alignItems:'baseline',gap:4,flexShrink:1,minWidth:0},
  speed:{fontSize:18,lineHeight:22,fontWeight:'600',fontVariant:['tabular-nums'],writingDirection:'ltr',flexShrink:1},
  unit:{fontSize:11.5,lineHeight:16,fontWeight:'500',writingDirection:'ltr'},
  arrow:{fontSize:14,fontWeight:'600'},
  chart:{flex:1,minWidth:0,maxWidth:255,justifyContent:'center'},
  chartStacked:{flex:0,width:'100%',maxWidth:'100%'},
  peakLabel:{fontSize:11,lineHeight:15,fontWeight:'600',fontVariant:['tabular-nums'],writingDirection:'ltr',marginBottom:2},
  serverCard:{direction:'ltr',alignItems:'center',gap:12,paddingHorizontal:16,paddingVertical:12,minHeight:68,borderWidth:1,borderRadius:18,overflow:'hidden'},
  serverText:{flex:1,minWidth:0,minHeight:44,alignItems:'center',gap:8},
  serverCopy:{flex:1,minWidth:0,gap:4,justifyContent:'center'},
  serverMetaRow:{direction:'ltr',alignItems:'center',gap:6,flexWrap:'wrap'},
  protocolBadge:{paddingHorizontal:8,paddingVertical:2,borderRadius:8,borderWidth:StyleSheet.hairlineWidth},
  protocolBadgeText:{fontSize:11,lineHeight:15,fontWeight:'600',writingDirection:'ltr'},
  pressedFeedback:{opacity:.78},
  serverLabel:{fontSize:12,lineHeight:18,fontWeight:'500'},
  serverName:{fontSize:15,fontWeight:'600',lineHeight:21},
  chevron:{fontSize:20,lineHeight:22,fontWeight:'500',flexShrink:0},
  switchWrap:{minWidth:48,minHeight:44,alignItems:'center',justifyContent:'center',flexShrink:0},
});
