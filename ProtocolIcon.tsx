import React from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import type {ProtocolChoiceId} from './VpnProtocolDesign';

const glyphs = {
  xray: {color:'#1d66a9',d:'M3 12h4l3-6 4 12 3-6h4'},
  anyconnect: {color:'#265789',d:'M12 3 4 6v6a9 9 0 0 0 8 9 9 9 0 0 0 8-9V6l-8-3Zm-4 9 3 3 5-6'},
  wireguard: {color:'#812633',d:'M5 8h14M5 16h14M8 5v6m8 2v6'},
  openvpn: {color:'#985519',d:'M6 17 12 6l6 11M8 13h8m-4 4v3'},
  amneziawg: {color:'#413585',d:'M4 17 8 7l4 10 4-10 4 10'},
  'just-dns': {color:'#177b72',d:'M4 3h16v6H4Zm0 6h16v6H4Zm8 6v5m-6 0h12M7 6h1m7 0h2M7 12h1m7 0h2'},
  ikev2: {color:'#466fb1', d:'M12 2.8 4 5.7v6.2c0 3.9 3.3 7 8 9.3 4.7-2.3 8-5.4 8-9.3V5.7L12 2.8ZM8.5 12l2.4 2.3 4.7-5'},
  l2tp:{color:'#177b72',d:'M12 3 4 6v6a9 9 0 0 0 8 9 9 9 0 0 0 8-9V6l-8-3Zm-5 9h10m-3-3 3 3-3 3'},
  sstp: {color:'#177b72', d:'M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Zm2 0V7a4 4 0 1 1 8 0v4m-4 4v2'},
  ssh: {color:'#555d8a', d:'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3.5 4 3 3-3 3m5 .2h4'},
} as const;

export default function ProtocolIcon({engine,size=32}:{engine:ProtocolChoiceId;size?:number}) {
  const glyph = glyphs[engine as keyof typeof glyphs];
  return <View accessible={false} importantForAccessibility="no-hide-descendants"
    style={[styles.badge,{width:size,height:size,borderRadius:Math.round(size*.24),backgroundColor:glyph?.color}]}>
      {glyph ? <Svg width={size*.64} height={size*.64} viewBox="0 0 24 24"><Path d={glyph.d} fill="none" stroke="#fff" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" /></Svg> : null}
  </View>;
}
const styles = StyleSheet.create({badge:{alignItems:'center',justifyContent:'center',flexShrink:0}});
