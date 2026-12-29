import React from 'react';
import {NativeModules,StyleSheet,View} from 'react-native';
import Svg,{Circle,Defs,LinearGradient,Path,Pattern,RadialGradient,Rect,Stop} from 'react-native-svg';
import {Text} from './AvaText';
import {useReduceMotion} from './AvaConnectionOrb';
import {RASHT_MAP_CENTER,countryFlagEmoji} from './AvaMapHints';
import type {AppLanguage} from './AppLanguage';
import {formatLocale,isRtlLanguage} from './AppLanguage';
import type {ActiveLayoutPalette} from './AvaTheme';

const geography = require('./assets/ava-world-110m.json') as {
  paths:string[];places:Record<string,[number,number,string,string]>;
};
const land=geography.paths.join(' ');
const api=NativeModules.AvaAndroidSetup as {homeExitCountry?:()=>Promise<string|null>}|undefined;

export function useExitCountry(session:number|null){
  const [result,setResult]=React.useState<{key:number;country:string|null}|null>(null);
  const completed=React.useRef<number|null>(null);
  React.useEffect(()=>{
    let current=true;
    if(session!==null&&completed.current!==session&&api?.homeExitCountry){
      const timer=setTimeout(()=>{
        void api.homeExitCountry!().then(country=>{
          if(current){completed.current=session;setResult({key:session,country:country&&/^[A-Z]{2}$/.test(country)?country:null});}
        }).catch(()=>{if(current){completed.current=session;setResult({key:session,country:null});}});
      },450);
      return ()=>{current=false;clearTimeout(timer);};
    }
    return ()=>{current=false;};
  },[session]);
  return result?.key===session?result.country:null;
}

export function resolveHomeMapColors(p:ActiveLayoutPalette,referenceMode=false){
  const dark=p.isDark??p.isNeon;
  const shade=p.homeVisual.mapShade;
  const mapTint=dark?p.homeVisual.mapLandDot:referenceMode?p.accent:p.mapAccent;
  const markerTint=dark?p.homeVisual.mapMarker:referenceMode?p.accent:p.mapAccent;
  return {shade,mapTint,markerTint};
}

export const HomeMap=React.memo(function HomeMap({palette:p,country,approximate=false,referenceMode=false}:{palette:ActiveLayoutPalette;country:string|null;approximate?:boolean;referenceMode?:boolean}){
  const dark=p.isDark??p.isNeon;
  const dashboardDark=referenceMode&&dark;
  const {shade,mapTint,markerTint}=resolveHomeMapColors(p,referenceMode);
  const [size,setSize]=React.useState({width:0,height:0});
  const place=country?geography.places[country]:undefined;
  const wide=size.width>size.height;
  const aspect=size.width/Math.max(1,size.height);
  const span=place?(wide?170:85):referenceMode?Math.max(90,270*aspect):(wide?730:475);
  const viewHeight=span/Math.max(.15,aspect);
  const x=place?.[0]??RASHT_MAP_CENTER[0];
  const y=place?.[1]??RASHT_MAP_CENTER[1];
  const tx=x-span*(place ? .66 : .50),ty=y-viewHeight*(place&&referenceMode ? .47 : .50);
  const target=React.useMemo(()=>[tx,ty,span,viewHeight],[tx,ty,span,viewHeight]);
  const cameraRef=React.useRef(target);
  const measuredRef=React.useRef(false);
  const [camera,setCamera]=React.useState(target);
  const reduce=useReduceMotion();
  React.useEffect(()=>{
    if(size.width<=0||size.height<=0)return;
    const from=cameraRef.current;
    if(!measuredRef.current||reduce||from[3]<=0||target[3]<=0){
      measuredRef.current=true;
      cameraRef.current=target;setCamera(target);return;
    }
    const start=Date.now();
    let frame=0;
    let last=0;
    const animate=()=>{
      const now=Date.now();
      const elapsed=Math.min(1,(now-start)/650);
      const progress=1-(1-elapsed)**3;
      if(now-last>=30||elapsed===1){
        last=now;
        const next=from.map((v,i)=>v+(target[i]-v)*progress);
        cameraRef.current=next;setCamera(next);
      }
      if(elapsed<1)frame=requestAnimationFrame(animate);
    };
    frame=requestAnimationFrame(animate);
    return()=>cancelAnimationFrame(frame);
  },[target,reduce]);
  const viewBox=camera[3]>0?camera.join(' '):target.join(' ');
  return <View style={[StyleSheet.absoluteFill,styles.map]} pointerEvents="none" importantForAccessibility="no-hide-descendants"
    onLayout={e=>{const {width,height}=e.nativeEvent.layout;setSize(old=>old.width===width&&old.height===height?old:{width,height});}}>
    {size.width>0&&size.height>0&&<>
      <Svg width="100%" height="100%" viewBox={viewBox}>
        <Defs>
          <Pattern id="avaLandDots" patternUnits="userSpaceOnUse" x={0} y={0} width={place?1.12:2.1} height={place?1.12:2.1}>
            <Circle cx={place ? .56 : 1.05} cy={place ? .56 : 1.05} r={place ? .19 : referenceMode ? .48 : .32} fill={mapTint} opacity={p.isGlass ? (referenceMode ? .76 : .58) : dashboardDark ? .68 : referenceMode ? .56 : dark ? .48 : .34}/>
          </Pattern>
          <RadialGradient id="avaMapPinHalo">
          <Stop offset="0" stopColor={markerTint} stopOpacity={.60}/>
          <Stop offset=".54" stopColor={markerTint} stopOpacity={.23}/>
          <Stop offset="1" stopColor={markerTint} stopOpacity={0}/>
        </RadialGradient></Defs>
        {!referenceMode&&<Path d={land} fill={p.mapAccent} fillOpacity={dark ? .045 : .025} fillRule="evenodd"/>}
        <Path d={land} fill="url(#avaLandDots)" fillRule="evenodd"/>
        {place&&<>
          {!approximate&&<Circle cx={x} cy={y} r={13} fill="url(#avaMapPinHalo)"/>}
          <Circle cx={x} cy={y} r={6.6} fill="none" stroke={markerTint} strokeOpacity={approximate ? .75 : .47} strokeWidth={.3} strokeDasharray={approximate?"1 1":undefined}/>
          <Circle cx={x} cy={y} r={2.25} fill={markerTint} stroke="#fff" strokeWidth={.64}/>
        </>}
      </Svg>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs><LinearGradient id="avaMapShade" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0" stopColor={shade} stopOpacity={referenceMode ? .36 : .69}/>
            <Stop offset=".30" stopColor={shade} stopOpacity={.12}/>
            <Stop offset=".53" stopColor={shade} stopOpacity={.16}/>
            <Stop offset="1" stopColor={shade} stopOpacity={referenceMode ? .37 : .99}/>
          </LinearGradient></Defs>
          <Rect width="100%" height="100%" fill="url(#avaMapShade)"/>
        </Svg>
      </View>
    </>}
  </View>;
});

export function MutedCountryFlag({country}:{country?:string|null}){
  const flag=countryFlagEmoji(country);
  return flag?<Text testID="ava-muted-location-flag" accessible={false} importantForAccessibility="no"
    accessibilityElementsHidden style={styles.mutedFlag}>{flag}</Text>:null;
}
export function HomeMapCountry({palette:p,language,country,unknown}:{palette:ActiveLayoutPalette;language:AppLanguage;country:string|null;unknown:string}){
  if(!country)return <Text testID="ava-map-country" style={[styles.location,{color:p.muted}]}>{unknown}</Text>;
  return <View style={[styles.countryRow,{flexDirection:isRtlLanguage(language)?'row-reverse':'row'}]}>
    <MutedCountryFlag country={country}/>
    <Text testID="ava-map-country" style={[styles.location,{color:p.mapAccent}]}>{serverCountryName(language,country)}</Text>
  </View>;
}
export function mappableCountry(code:string|null):string|null{
  return code&&Object.prototype.hasOwnProperty.call(geography.places,code)?code:null;
}
export function serverCountryName(language:AppLanguage,country:string){
  const fallback=geography.places[country]?.[language==='fa'?3:2]||country;
  let name=fallback;
  try {name=new Intl.DisplayNames([formatLocale(language)],{type:'region'}).of(country)||fallback;}catch{}
  return name;
}
const styles=StyleSheet.create({
  map:{overflow:'hidden'},
  countryRow:{direction:'ltr',gap:6,alignItems:'center',justifyContent:'center',maxWidth:'100%'},
  mutedFlag:{opacity:.43,fontSize:13,lineHeight:19,textAlign:'center'},
  location:{textAlign:'center',fontSize:13,lineHeight:19,fontWeight:'600',marginTop:-4},
});
