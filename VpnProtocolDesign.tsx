import React from 'react';
import {Pressable, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {Text} from './AvaText';
import {getLatencyColors, getLatencyValueColor, isDarkPalette, resolveCardSurface, type ActiveLayoutPalette, type LatencyTone} from './AvaTheme';
import type {Engine} from './VpnWorkspace';

export type ProtocolChoiceId = Engine | 'just-dns';

export type ProtocolDesignItem = {
  id: ProtocolChoiceId;
  title: string;
  subtitle: string;
  selected?: boolean;
  disabled?: boolean;
  available?: boolean;
};

export type CardIcon = ProtocolChoiceId | 'profile';
type CardItem = Omit<ProtocolDesignItem,'id'> & {
  id: CardIcon;
  extra?: string;
  ping?: string;
  pingTone?: LatencyTone;
  hint?: string;
  accessibilityName?: string;
  testID?: string;
};
type CardProps = {
  palette: ActiveLayoutPalette;
  rtl: boolean;
  selection: boolean;
  selectedLabel: string;
  unavailableLabel: string;
  square?: boolean;
};
export type ProfileDesignItem = CardItem & {index:number};
type Props = {
  items: readonly ProtocolDesignItem[];
  palette: ActiveLayoutPalette;
  rtl: boolean;
  selection: boolean;
  selectedLabel: string;
  unavailableLabel: string;
  onSelect: (id: ProtocolChoiceId) => void;
};

const icons: Record<CardIcon, {body?: string; main: string; detail?: string}> = {
  profile: {
    body:'M8 3.8h14l6 6.5v21.9H8Z',
    main:'M8 3.8h14l6 6.5v21.9H8Z M22 4v7h6 M12 17h12 M12 22h12 M12 27h7',
  },
  xray: {
    main: 'M12.6 23.4 23.4 12.6M11.5 26.1a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0ZM30.1 9.9a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0Z',
    detail: 'm11 12 3.8 3.8m6.4 6.4 3.8 3.8M11.5 9.9a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0ZM30.1 26.1a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0Z',
  },
  anyconnect: {
    body: 'M18 3.2 31 8.6V17c0 6.7-5 12.7-13 16.3C10 29.7 5 23.7 5 17V8.6Z',
    main: 'M5 8.6 18 3.2 31 8.6V16m-.8 4.2C28.6 25.6 24.5 30.4 18 33.3 10 29.7 5 23.7 5 17m5-2a10.7 10.7 0 0 1 16 0M5 16l5.5 2.3m20.1.9-5.1 1.7',
    detail: 'M14.2 19.1a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0ZM25.8 21a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0Z',
  },
  wireguard: {
    body: 'M18 3.2 31 8.6V17c0 6.7-5 12.7-13 16.3C10 29.7 5 23.7 5 17V8.6Z',
    main: 'M18 3.2 31 8.6V17c0 6.7-5 12.7-13 16.3C10 29.7 5 23.7 5 17V8.6Zm-6.7 3 8.9 8.9m6.8-8.6-7.9 7.6M7.2 11.1 23.5 27m5.9-15.6L13 28.1m-6.5-6.5 5.1-5.2m12.2 1.8 5.8 5.9',
    detail: 'm12.6 20.3 3.1-3.1m4.2 4.2 3.1-3.1',
  },
  ikev2: {
    body: 'M18 3.2 31 8.6V17c0 6.7-5 12.7-13 16.3C10 29.7 5 23.7 5 17V8.6Z',
    main: 'M18 3.2 31 8.6V17c0 6.7-5 12.7-13 16.3C10 29.7 5 23.7 5 17V8.6Zm-3.7 24a4.1 4.1 0 1 1 0-8.2 4.1 4.1 0 0 1 0 8.2Zm3.1-7.1 6.7-6.7m-2.8 2.9 3.8 3.9m-1.6-6 2 2',
  },
  openvpn: {
    body: 'M9 29a15 15 0 1 1 18 0l-3.5-4.1a9.5 9.5 0 1 0-11 0Z',
    main: 'M9 29a15 15 0 1 1 18 0m-4.1-4.7a9.4 9.4 0 1 0-9.8 0',
    detail: 'M14.7 17a3.3 3.3 0 1 1 4.8 2.9l2.4 9.7h-7.8l2.4-9.7a3.3 3.3 0 0 1-1.8-2.9Z',
  },
  l2tp: {
    body:'M18 3 31 8v9c0 6-5 12-13 16C10 29 5 23 5 17V8Z',
    main:'M18 3 31 8v9c0 6-5 12-13 16C10 29 5 23 5 17V8Z M11 17h14m-4-4 4 4-4 4m-6-4-4-4m0 4 4 4',
  },
  sstp: {
    body: 'M9 27a7.3 7.3 0 0 1-1-14.5 10 10 0 0 1 19.5 0A7.3 7.3 0 0 1 27 27Z',
    main: 'M8.8 27.1a7.2 7.2 0 0 1-.7-14.2 10.2 10.2 0 0 1 19.8 0 7.2 7.2 0 0 1-.7 14.2m-13.6-4.9v-1.6a4.4 4.4 0 1 1 8.8 0v1.6m-10 0h11.2v9H12.4Z',
    detail: 'M18 25.4v2.7',
  },
  amneziawg: {
    body: 'M18 3.7 32 10v5.5L18 22 4 15.5V10Z',
    main: 'M18 3.7 32 10v5.5L18 22 4 15.5V10Zm-14 16.4 14 6.4 14-6.4M8 26l10 5 10-5m-8.7 6.5L18 34l-1.3-1.5',
    detail: 'm8 13 10-4.3 10 4.3m-10-4.3v8.9',
  },
  'just-dns': {
    body:'M6 4.8h24a2 2 0 0 1 2 2v14.8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.8a2 2 0 0 1 2-2Z',
    main:'M6 4.8h24a2 2 0 0 1 2 2v6.2H4V6.8a2 2 0 0 1 2-2Zm-2 8.2h28v8.4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Zm14 10.4v7.4m-10 0h20',
    detail:'M9 8.9h2m-2 9.3h2m10-9.3h6m-6 9.3h6',
  },
  ssh: {
    body: 'M6 6h24a2.6 2.6 0 0 1 2.6 2.6v18.8A2.6 2.6 0 0 1 30 30H6a2.6 2.6 0 0 1-2.6-2.6V8.6A2.6 2.6 0 0 1 6 6Z',
    main: 'M6 6h24a2.6 2.6 0 0 1 2.6 2.6v18.8A2.6 2.6 0 0 1 30 30H6a2.6 2.6 0 0 1-2.6-2.6V8.6A2.6 2.6 0 0 1 6 6Zm4 7.7 4.8 4.2-4.8 4.2m8.6.1h7.1',
  },
};

function Icon({id, color, size = 40}: {id: CardIcon; color: string; size?: number}) {
  const icon = icons[id];
  return <View style={[styles.iconBox, size !== 40 && {width: size + 2, height: size}]} accessible={false} importantForAccessibility="no-hide-descendants">
    <Svg width={size} height={size} viewBox="0 0 36 36">
      {!!icon.body && <Path d={icon.body} fill={color} fillOpacity={0.11} />}
      <Path d={icon.main} stroke={color} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {!!icon.detail && <Path d={icon.detail} stroke={color} strokeOpacity={0.72} strokeWidth={1.85} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  </View>;
}

export function ProtocolCardIcon({id, palette, selected = false, connected = false, size = 34}: {
  id: CardIcon; palette: ActiveLayoutPalette; selected?: boolean; connected?: boolean; size?: number;
}) {
  const dark = isDarkPalette(palette);
  const color = connected
    ? palette.success
    : dark
      ? (selected ? palette.accent : blend(palette.muted, palette.accent, 0.30))
      : palette.accent;
  return <Icon id={id} color={color} size={size} />;
}

export function protocolCardSurface(palette: ActiveLayoutPalette, selected: boolean, connected = false, options?: {translucent?: boolean}) {
  const dark = isDarkPalette(palette);
  const active = selected || connected;
  if (palette.isGlass && palette.glass && options?.translucent) {
    return {
      base: active ? palette.glass.cardActive : palette.glass.card,
      border: connected ? palette.success : selected ? palette.accent : palette.glass.border,
      topHighlight: palette.glass.highlight,
    };
  }
  const base = active
    ? dark ? blend(palette.accentSoft, palette.page, 0.20) : palette.accentSoft
    : dark ? blend(palette.panel, palette.muted, 0.04) : palette.panel;
  const border = connected
    ? palette.success
    : selected
      ? palette.accent
      : dark ? blend(palette.line, palette.muted, 0.14) : palette.line;
  return {base, border, topHighlight: undefined as string | undefined};
}

const blend = (from: string, to: string, t: number) => '#' + [1,3,5].map(i => {
  const a = parseInt(from.slice(i,i+2),16), b = parseInt(to.slice(i,i+2),16);
  return Math.round(a + (b-a)*t).toString(16).padStart(2,'0');
}).join('');

function SelectedBadge({accent, actionInk, rtl}: {accent: string; actionInk: string; rtl: boolean}) {
  return <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
    style={[styles.checkBadge, {backgroundColor: accent}, rtl ? styles.badgeLeft : styles.badgeRight]}>
    <Svg width={11} height={11} viewBox="0 0 16 16" accessible={false}>
      <Path d="M3.2 8.4 6.5 11.7 12.8 4.8" fill="none" stroke={actionInk} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  </View>;
}

export const SelectedCheckBadge = SelectedBadge;

function ProtocolCard({item, palette, rtl, selection, selectedLabel, unavailableLabel, square = false, onSelect, onEdit, editLabel}: CardProps & {item: CardItem;onSelect:()=>void;onEdit?:()=>void;editLabel?:string}) {
  const [focused, setFocused] = React.useState(false);
  const dark = isDarkPalette(palette);
  const selected = !!item.selected;
  const disabled = !!item.disabled || item.available === false;
  const subtitle = item.available === false ? (item.hint||unavailableLabel) : item.subtitle;
  const {base, border: baseBorder, topHighlight} = protocolCardSurface(palette, selected, false, {translucent: palette.isGlass});
  const line = focused ? palette.accent : baseBorder;
  const iconColor = dark ? (selected ? palette.accent : blend(palette.muted,palette.accent,0.30)) : palette.accent;
  const pingColors = item.ping ? getLatencyColors(palette, item.pingTone ?? 'good') : null;
  const pingIsNumeric = !!item.ping && /\bms\b/i.test(item.ping);
  const cardAlt = resolveCardSurface(palette, {translucent: false, alt: true});
  return <Pressable
    testID={item.testID}
    accessibilityRole={selection?'radio':'button'}
    accessibilityLabel={item.accessibilityName || item.title}
    accessibilityHint={item.ping ? `${subtitle} · ${item.ping}` : subtitle}
    accessibilityState={{...(selection?{checked:selected}:{}),disabled}}
    disabled={!!item.disabled || (disabled&&!onEdit)}
    focusable={!disabled||!!onEdit}
    onFocus={() => setFocused(true)}
    onBlur={() => setFocused(false)}
    onPress={disabled?undefined:onSelect}
    onLongPress={item.disabled?undefined:onEdit}
    accessibilityActions={onEdit&&!item.disabled?[{name:"longpress",label:editLabel}]:undefined}
    onAccessibilityAction={e=>{if(e.nativeEvent.actionName==="longpress")onEdit?.();}}
    style={({pressed}) => [
      styles.card,
      square && styles.squareCard,
      {backgroundColor:base,borderColor:line,borderRadius:palette.surfaceRadius,borderWidth:selected||focused?1.5:1},
      focused && {borderWidth:2},
      pressed && !disabled && {backgroundColor:palette.raised || cardAlt.backgroundColor,opacity:0.86},
      disabled && !selected && styles.disabled,
    ]}
  >
    {!!topHighlight && <View pointerEvents="none" style={[styles.glassHighlight,{backgroundColor:topHighlight}]} />}
    {selected && item.available !== false && <SelectedBadge accent={palette.accent} actionInk={palette.actionInk} rtl={rtl} />}
    <Icon id={item.id} color={iconColor} size={square ? 34 : 38} />
    <Text accessible={false} style={[styles.title,square&&styles.squareTitle,{color:palette.ink},((/^[\x20-\x7E]+$/.test(item.title)&&/\d/.test(item.title))||item.id==='ikev2')&&{fontFamily:'sans-serif'}]} numberOfLines={2}>{item.title}</Text>
    <View pointerEvents="none" style={[styles.subtitleRow,{flexDirection:rtl ? 'row-reverse' : 'row'}]}>
      <Text accessible={false} numberOfLines={item.available===false?2:square?1:2} style={[styles.subtitle,{color:selected && item.available !== false ? palette.accent : palette.muted,fontWeight:selected && item.available !== false ? '600' : '400',writingDirection:rtl ? 'rtl' : 'ltr'}]}>{subtitle}</Text>
    </View>
    {!!item.extra && <Text accessible={false} numberOfLines={1} style={[styles.profileName,{color:palette.muted,writingDirection:'ltr',fontFamily:'monospace'}]}>{item.extra}</Text>}
    {!!item.ping && pingColors && <View pointerEvents="none" style={[styles.pingPill,{backgroundColor:pingColors.bg,borderColor:pingColors.border}]}>
      <Text accessible={false} numberOfLines={1} style={[styles.pingText,{color:pingIsNumeric?getLatencyValueColor(palette,item.pingTone ?? 'good'):pingColors.text,writingDirection:pingIsNumeric?'ltr':rtl?'rtl':'ltr'}]}>{item.ping}</Text>
    </View>}
  </Pressable>;
}

export default function VpnProtocolDesign(props: Props) {
  const {fontScale}=useWindowDimensions();
  const [width, setWidth] = React.useState(0);
  const compact = width > 0 && width < Math.max(262,232*fontScale);
  const onLayout = React.useCallback((event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width), []);
  const rows: ProtocolDesignItem[][] = [];
  for (let i=0; i<props.items.length; i+=compact ? 1 : 2) rows.push(props.items.slice(i,i+(compact ? 1 : 2)));
  return <View onLayout={onLayout} accessibilityRole={props.selection?'radiogroup':undefined} style={styles.grid}>
    {rows.map(row => <View key={row[0].id} style={[styles.row,{flexDirection:props.rtl ? 'row-reverse' : 'row'}]}>
      {row.map(item => <ProtocolCard key={item.id} item={item} palette={props.palette} rtl={props.rtl} selection={props.selection}
        selectedLabel={props.selectedLabel} unavailableLabel={props.unavailableLabel} onSelect={()=>props.onSelect(item.id)} />)}
      {!compact && row.length === 1 && row[0].id !== 'just-dns' && <View style={styles.spacer} />}
    </View>)}
  </View>;
}

export function SubscriptionProfileGrid({items,onPick,onEdit,editLabel,...props}:Omit<CardProps,'selection'> & {
  items:readonly ProfileDesignItem[];onPick:(index:number)=>void;onEdit?:(index:number)=>void;editLabel?:string;
}){
  const {fontScale}=useWindowDimensions();
  const [width,setWidth]=React.useState(0);
  const columns=width>0&&width<Math.max(262,232*fontScale)?1:2;
  const rows:ProfileDesignItem[][]=[];
  for(let i=0;i<items.length;i+=columns)rows.push(items.slice(i,i+columns));
  return <View testID="ava-profile-grid" accessibilityRole="radiogroup" style={styles.grid}
    onLayout={e=>setWidth(e.nativeEvent.layout.width)}>
    {rows.map(row=><View key={row[0].index} style={[styles.row,{flexDirection:props.rtl?'row-reverse':'row'}]}>
      {row.map(item=><ProtocolCard key={item.index} {...props} square={columns === 2 && fontScale <= 1.25} selection item={item} onSelect={()=>onPick(item.index)} onEdit={onEdit?()=>onEdit(item.index):undefined} editLabel={editLabel}/>)}
      {columns === 2 && row.length === 1 && <View style={styles.spacer} />}
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  grid:{gap:12},
  row:{gap:12,alignItems:'stretch',direction:'ltr'},
  spacer:{flex:1},
  card:{flex:1,minWidth:0,minHeight:128,paddingHorizontal:12,paddingVertical:14,borderWidth:1,
    overflow:'hidden',alignItems:'center',justifyContent:'center',gap:6},
  glassHighlight:{position:'absolute',top:0,left:0,right:0,height:1},
  squareCard:{minHeight:152,paddingHorizontal:10,paddingVertical:12,gap:4},
  checkBadge:{position:'absolute',top:10,width:20,height:20,borderRadius:10,alignItems:'center',justifyContent:'center'},
  badgeRight:{right:10},
  badgeLeft:{left:10},
  disabled:{opacity:0.47},
  iconBox:{width:40,height:40,alignItems:'center',justifyContent:'center'},
  title:{fontSize:16,lineHeight:23,fontWeight:'600',textAlign:'center',alignSelf:'stretch',writingDirection:'auto'},
  squareTitle:{fontSize:15,lineHeight:21},
  subtitleRow:{minWidth:0,alignSelf:'stretch',alignItems:'center',justifyContent:'center',gap:4,direction:'ltr'},
  subtitle:{flexShrink:1,fontSize:12.5,lineHeight:18,textAlign:'center'},
  pingPill:{paddingHorizontal:8,paddingVertical:3,borderRadius:8,borderWidth:1,alignItems:'center',justifyContent:'center',maxWidth:'100%',marginTop:2},
  pingText:{fontSize:11.5,lineHeight:16,fontWeight:'600',textAlign:'center',includeFontPadding:false,fontVariant:['tabular-nums']},
  profileName:{fontSize:12,lineHeight:17,textAlign:'center',alignSelf:'stretch',writingDirection:'auto'},
});
