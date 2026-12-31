import KillSwitchSettings from './KillSwitchSettings';
import {ExitTimeZoneCard, useExitTimeZone} from './ExitTimeZone';
import {gpsSession, useExitGps} from './ExitGps';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Keyboard, KeyboardAvoidingView, Image, Linking, Modal, NativeModules, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, View, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AvaNeonDashboard from './AvaNeonDashboard';
import AvaStartupMotion from './AvaStartupMotion';
import {STARTUP_MOTION_MS,STARTUP_FAILSAFE_MS,startupLayoutReady} from './AvaStartupGate';
import {useReduceMotion} from './AvaConnectionOrb';
import {exitLocationPreference,flagCountry,profileFragment} from './AvaMapHints';
import {HomeMap,mappableCountry,serverCountryName,useExitCountry} from './AvaHomeMap';
import {ControlLabel, Text, TextInput} from './AvaText';
import {formatLocale, isRtlLanguage, type AppLanguage} from './AppLanguage';
import {vpnTranslations} from './VpnTranslations';
import {vpnErrorTranslations} from './VpnErrorTranslations';
import XraySubscriptionGesture, {type RevealSide} from './XraySubscriptionGesture';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Svg, {Path} from 'react-native-svg';
import { getLatencyColors, getLatencyValueColor, getLayoutTokens, latencyToneForMs, type ColorScheme, type LatencyTone, type LayoutTheme } from './AvaTheme';
import SharedSettings, {type ThemeSettingsProps} from './SharedSettings';
import AvaAccountStrip from './AvaAccountStrip';
import {AvaDebugPanel,useAvaDebug} from './AvaDebug';
import {hwidErrorMessage} from './AvaHwidErrors';
import {useOrdinaryUsageRefresh} from './useOrdinaryUsageRefresh';
import {AvaAppUpdateBanner,AvaAppUpdateSettings,useAvaAppUpdates} from './AvaAppUpdates';
import {isAvaIssuedLink,isAvaServiceLink,queryAvaSubscriptionUsername,type AvaImportResult} from './AvaServiceAccount';
import {awaitingVpn,phaseAfterSelection,type Attempt} from './VpnSubmissionState';
import {XraySettingsPanel, XrayAppTrafficPanel, useXraySettings} from './XraySettings';
import { useXrayBulkProbe } from './useXrayBulkProbe';
import AndroidVpnSetup from './AndroidVpnSetup';
import HeaderControl from './HeaderControl';
import {quickVpn,quickFingerprint} from './QuickVpnBridge';
import JustDns, {dnsNative, dnsText, initialDns} from './JustDns';
import LocalProxySettings from './LocalProxySettings';
import AnyConnectEditor from './AnyConnectEditor';
import WireGuardClientPanel from './WireGuardClientPanel';
import ExtraVpnPanel from './ExtraVpnPanel';
import {componentText} from './ComponentTranslations';
import VpnProtocolDesign,{ProtocolCardIcon,SelectedCheckBadge,SubscriptionProfileGrid,protocolCardSurface,type CardIcon,type ProfileDesignItem} from './VpnProtocolDesign';
import {ScreenHalo, useHomeRates, type Rate} from './VpnHomeDesign';
import {extraEngines,isExtraEngine,type ExtraEngine} from './ExtraVpnProfiles';
import XrayQrPreview, {nativeQr, type XrayQrOutput} from './XrayQrPreview';
import {classifyXrayQr,dnsCarrierKinds,xrayQrExport,type XrayQrKind} from './XrayQrPayload';
import {parseSubscriptionNativeArgs,selectSubscriptionDefault,subscriptionNativeEngine,subscriptionRowsForDisplay,extendedSubscriptionKind,wrapperSubscriptionKind,type SubscriptionSelectionEngine} from './AvaSubscriptionSelection';
import {classifyQuickImport,type SubscriptionProvider} from './AvaQuickImport';
import {editableUri,updateEditableUri} from './AvaProfileEditor';
import {dnsResolverDraft,applyDnsResolverDraft,type DnsResolverDraft} from './AvaDnsResolverEditor';

type Screen = 'home' | 'dns' | 'protocols' | 'add' | 'setup' | 'library' | 'subscriptions';
type SetupOrigin = 'home' | 'add' | 'library' | 'protocols';
const protocolHint: Record<Engine,string> = {
  xray: 'ساب، لینک تکی یا QR', anyconnect: 'آدرس سرور و اطلاعات ورود',
  wireguard: 'فایل، متن کانفیگ یا QR', ikev2: 'آدرس سرور و اطلاعات ورود',
  openvpn: 'فایل یا متن .ovpn', sstp: 'آدرس HTTPS و اطلاعات ورود', l2tp: 'آزمایشی · آدرس سرور، اطلاعات ورود و PSK',
  amneziawg: 'فایل یا متن .conf', ssh: 'سرور SSH با تونل TUN',
};
export type Engine = 'wireguard' | 'ikev2' | 'xray' | 'anyconnect' | ExtraEngine;
type RuntimeEngine=Engine|'mmdssh';
const comparisonBridge=NativeModules.AvaTrafficHistory as undefined|{prepareComparison(engine:string,url:string):Promise<string|null>;cancelComparison(id:string):Promise<void>};
async function armComparison(engine:RuntimeEngine,url:string):Promise<string|null>{
  try{return await comparisonBridge?.prepareComparison(engine,url)??null;}catch{return null;}
}
async function cancelComparison(id:string|null){
  if(id)try{await comparisonBridge?.cancelComparison(id);}catch{}
}

const engines = [['xray', 'Xray'], ['anyconnect', 'AnyConnect'], ['wireguard', 'WireGuard'], ['ikev2', 'IKEv2'], ...extraEngines] as const;
const engineIds = engines.map(([id]) => id);
const selectableUiEngine=(engine:SubscriptionSelectionEngine):Engine=>engine==='mmdssh'?'ssh':engine;
const runtimeEngineIds:RuntimeEngine[]=[...engineIds,'mmdssh'];
type StoredSource = {id: string; kind: 'profile' | 'subscription'; label: string; provider?:SubscriptionProvider};
type SubscriptionRow = { name: string; kind: string; profile: string | null; nativeConfig?:string; localEdit?:boolean; localEditKey?:string; dnsResolverKey?:string };
type StoredSelection = StoredSource & {value:string; rows:SubscriptionRow[]; selected:number|null;usage?:string|null};
type RememberedAnyConnect = {server: string; username: string};
type Phase = 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'failed' | 'unsupported' | 'unknown';
type OpenVpnSummary={hasPassword:boolean;canConnect:boolean;fingerprint?:string};

function smartDnsEndpoint(row:SubscriptionRow):string|null {
  if(row.kind!=='SmartDNS'||!row.nativeConfig)return null;
  try{
    const args=JSON.parse(row.nativeConfig);
    if(!Array.isArray(args)||args.length!==1||typeof args[0]!=='string')return null;
    const endpoint=args[0];
    const parts=endpoint.split(':');
    if(parts.length>2||!/^([A-Za-z0-9.-]{1,253})$/.test(parts[0])||
       (parts.length===2&&(!/^\d{1,5}$/.test(parts[1])||Number(parts[1])<1||Number(parts[1])>65535)))return null;
    return endpoint;
  }catch{return null;}
}

function telegramProxyLink(row:SubscriptionRow):string|null {
  if(row.kind!=='MTProto'||!row.nativeConfig)return null;
  try{
    const args=JSON.parse(row.nativeConfig);
    if(!Array.isArray(args)||args.length!==1||typeof args[0]!=='string')return null;
    const link=args[0];
    if(!/^tg:\/\/proxy\?[^#\s]+$/i.test(link)||link.length>4096)return null;
    const pairs=link.slice(link.indexOf('?')+1).split('&').map((part:string)=>part.split('='));
    if(pairs.length!==3||pairs.some((v:string[])=>v.length!==2))return null;
    const params=Object.fromEntries(pairs.map(([k,v]:string[])=>[decodeURIComponent(k),decodeURIComponent(v)]));
    if(!/^[A-Za-z0-9.:[\]-]{1,253}$/.test(params.server||'')||!/^[0-9]{1,5}$/.test(params.port||'')||
      Number(params.port)<1||Number(params.port)>65535||!/^[a-f0-9]{32,1024}$/i.test(params.secret||''))return null;
    return link;
  }catch{return null;}
}

function subscriptionEndpointLabel(row:SubscriptionRow):string|undefined {
  const decodeBase64=(value:string):string|undefined=>{
    const normalized=value.replace(/-/g,'+').replace(/_/g,'/');
    if(!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized))return undefined;
    const padded=normalized.replace(/=+$/,'')+'='.repeat((4-normalized.replace(/=+$/,'').length%4)%4);
    return globalThis.atob?.(padded);
  };
  const authorityLabel=(value:string,defaultPort?:string):string|undefined=>{
    let authority=value.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i,'').split(/[/?#]/,1)[0];
    const at=authority.lastIndexOf('@');
    if(at>=0)authority=authority.slice(at+1);
    if(!authority)return undefined;
    const match=authority.match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
    if(!match)return undefined;
    return `${match[1]}${match[2]?`:${match[2]}`:defaultPort?`:${defaultPort}`:''}`;
  };
  let args:string[]=[];
  try { const parsed=JSON.parse(row.nativeConfig||'null'); if(Array.isArray(parsed))args=parsed.filter((v):v is string=>typeof v==='string'); } catch {}
  if(args.length){
    if(row.kind==='SSH')return authorityLabel(`${args[0]}:${args[1]}`);
    if(row.kind==='OpenConnect'||row.kind==='SSTP'||row.kind==='SoftEther (SSTP)')return authorityLabel(args[0]);
    if(row.kind==='IKEv2'||row.kind==='L2TP/IPsec')return authorityLabel(args[0],'500');
    if(row.kind==='OpenVPN TCP'||row.kind==='OpenVPN UDP'){
      const remote=args[0].match(/^\s*remote\s+([^\s#;]+)(?:\s+(\d+))?/im);
      return remote?authorityLabel(`${remote[1]}${remote[2]?`:${remote[2]}`:''}`):undefined;
    }
    if(row.kind==='WireGuard'||row.kind==='AmneziaWG'){
      const endpoint=args[0].match(/^\s*Endpoint\s*=\s*([^\s#;]+)/im)?.[1];
      return endpoint?authorityLabel(endpoint):undefined;
    }
  }
  const link=row.profile?.trim();
  if(!link)return undefined;
  if(dnsCarrierKinds.has(row.kind.toLowerCase())||row.kind.toLowerCase()==='dns tunnel') {
    // Opaque DNS-carrier share encodings contain private keys and passwords,
    // never use their base64 body as an endpoint label.
    return undefined;
  }
  if(link.startsWith("ava-core:")){
    try{
      const data=JSON.parse(link.slice("ava-core:".length))?.outbounds?.[0];
      const settings=data?.settings;
      const server=settings?.vnext?.[0]??settings?.servers?.[0]??settings;
      if(typeof settings?.peers?.[0]?.endpoint==="string")return authorityLabel(settings.peers[0].endpoint);
      if(typeof server?.address==="string")return authorityLabel(`${server.address.includes(":")?"["+server.address+"]":server.address}${server.port?":"+server.port:""}`);
    }catch{}
    return undefined;
  }
  if(['MASQUE','HYSTERIA','HYSTERIA2','HY2','WIREGUARD_XRAY'].includes(row.kind) && link.startsWith('ava-outbound:')){
    try{
      const data=JSON.parse(link.slice('ava-outbound:'.length));
      if(data?.protocol==='wireguard' && typeof data?.settings?.peers?.[0]?.endpoint==='string') return authorityLabel(data.settings.peers[0].endpoint);
      const host=data?.settings?.address;
      const port=data?.settings?.port;
      if(['masque','hysteria'].includes(data?.protocol) && typeof host==='string' && /^[A-Za-z0-9.:-]+$/.test(host)
        && Number.isInteger(port) && port>=1 && port<=65535){
        return authorityLabel(`${host.includes(':')?`[${host}]`:host}:${port}`);
      }
    }catch{}
    return undefined;
  }
  // Shadowsocks legacy links encode method, password, host and port together.
  if(row.kind==='SS'){
    const encoded=link.slice('ss://'.length).split(/[?#]/,1)[0];
    const decoded=encoded.slice(encoded.lastIndexOf('@')+1);
    const endpoint=decoded.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
    if(endpoint)return `${endpoint[1]}:${endpoint[2]}`;
    try{
      const binary=decodeBase64(encoded);
      const legacy=binary?.match(/@(\[[^\]]+\]|[^:]+):(\d+)$/);
      if(legacy)return `${legacy[1]}:${legacy[2]}`;
    }catch{}
    return undefined;
  }
  // VMess links carry their server address in a base64 encoded JSON record.
  if(row.kind==='VMESS'){
    try{
      const encoded=link.slice('vmess://'.length).split(/[?#]/,1)[0];
      const decoded=decodeBase64(encoded);
      if(decoded){const config=JSON.parse(decoded);return authorityLabel(`${config.add}:${config.port}`);}
    }catch{}
    return undefined;
  }
  const standard=link.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/i);
  if(standard)return `${standard[1]}${standard[2]?`:${standard[2]}`:''}`;
  return undefined;
}

function subscriptionProtocolLabel(kind:string):string {
  const labels:Record<string,string>={SS:'Shadowsocks',SHADOWSOCKS:'Shadowsocks',VMESS:'VMess',VLESS:'VLESS',TROJAN:'Trojan',OpenConnect:'AnyConnect',SSH:'SSH',SOCKS:'SOCKS',SOCKS5:'SOCKS5',HY2:'Hysteria2',HYSTERIA2:'Hysteria2',HYSTERIA:'Hysteria2','HYSTERIA2-NATIVE':'Hysteria2 Native',ANYTLS:'AnyTLS',TUIC:'TUIC',SHADOWTLS:'ShadowTLS',WIREGUARD_XRAY:'WireGuard (Xray)',WireGuard:'WireGuard (Native)',MIERU:'Mieru',TRUSTTUNNEL:'TrustTunnel',SHADOWQUIC:'ShadowQUIC',SUDOKU:'Sudoku',NAIVE:'NaiveProxy · TCP','NAIVE+HTTPS':'NaiveProxy HTTPS · TCP','NAIVE+QUIC':'NaiveProxy QUIC','STUNNEL+TLS':'Stunnel TLS · TCP',STUNNEL:'Stunnel TLS',STEALTH:'Stealth',SOFTETHER:'SoftEther',WS:'WSTunnel (WS)',WSS:'WSTunnel (WSS)',WSTUNNEL:'WSTunnel TLS · TCP',DNSTT:'DNSTT',VAYDNS:'VayDNS',SLIPSTREAM:'SlipStream',MASTERDNS:'MasterDNS',STORMDNS:'StormDNS',COTTENDNS:'CottenDNS',SOAR:'Soar'};
  return labels[kind]||kind;
}
function subscriptionLinkName(row:SubscriptionRow):string|undefined {
  const link=row.profile?.trim();
  if(!link)return undefined;
  if(dnsCarrierKinds.has(row.kind.toLowerCase())||row.kind.toLowerCase()==='dns tunnel')return undefined;
  const clean=(value:string)=>value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g,'').trim().slice(0,100);
  const decode=(value:string)=>{try{return decodeURIComponent(value.replace(/\+/g,'%2B'));}catch{return value;}};
  const nameKeys=['remarks','remark','ps','name','title','tag','config-name'];
  const jsonName=(record:Record<string,unknown>)=>{
    for(const key of nameKeys){
      const value=record?.[key];
      if(typeof value==='string'&&clean(value)&&clean(value).toLowerCase()!=='subscription profile')return clean(value);
    }
    return undefined;
  };
  if(link.startsWith('ava-outbound:')){
    try{return jsonName(JSON.parse(link.slice('ava-outbound:'.length)));}catch{return undefined;}
  }
  const fragment=link.includes('#')?clean(decode(link.slice(link.indexOf('#')+1))):'';
  if(fragment&&fragment.toLowerCase()!=='subscription profile')return fragment;
  const query=link.split('#',1)[0].split('?').slice(1).join('?');
  const params=new Map<string,string>();
  for(const pair of query.split('&')){
    if(!pair)continue;
    const [rawKey,...rawValue]=pair.split('=');
    const key=decode(rawKey).toLocaleLowerCase();
    if(!params.has(key))params.set(key,clean(decode(rawValue.join('='))));
  }
  for(const key of nameKeys){
    const value=params.get(key);if(value&&value.toLowerCase()!=='subscription profile')return value;
  }
  if(row.kind==='VMESS'){
    try{
      const encoded=link.slice(link.indexOf('://')+3).split(/[?#]/,1)[0];
      const normalized=encoded.replace(/-/g,'+').replace(/_/g,'/');
      const padded=normalized+'='.repeat((4-normalized.length%4)%4);
      const raw=globalThis.atob(padded);
      const utf8=decodeURIComponent(Array.from(raw,ch=>'%'+ch.charCodeAt(0).toString(16).padStart(2,'0')).join(''));
      return jsonName(JSON.parse(utf8));
    }catch{}
  }
  return undefined;
}
function subscriptionConfigLabel(row:SubscriptionRow):string|undefined {
  const name=row.name.trim();
  if(row.localEdit&&name)return name;
  const generic=(candidate:string)=>!candidate||candidate.toLocaleLowerCase()==='subscription profile'||candidate.toLocaleLowerCase()===row.kind.toLocaleLowerCase()||new RegExp(`^${row.kind.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\s+\\d+$`,'i').test(candidate);
  // For embedded outbounds, the panel's outer profile name can differ from the inner tag.
  const endpoint=subscriptionEndpointLabel(row);
  const providedName=!generic(name)&&(!endpoint||name!==`${row.kind} · ${endpoint}`)?name:undefined;
  if(!row.profile&&name&&name!==row.kind)return name;
  if(row.profile?.startsWith('ava-outbound:')&&providedName)return providedName;
  return subscriptionLinkName(row)||providedName;
}
function singleProfileLabelRow(value:string):SubscriptionRow|undefined {
  const scheme=/^([a-z][a-z0-9+.-]*):\/\//i.exec(value)?.[1];
  if(scheme){
    const lower=scheme.toLowerCase();
    if(lower==='dnst'||lower==='slipnet') {
      const explicit=lower==='dnst'&&/^dnst:\/\/[^/?#]+\/([a-z]+)\//i.exec(value)?.[1];
      const label=typeof explicit==='string'&&dnsCarrierKinds.has(explicit.toLowerCase())?explicit.toUpperCase():'DNS Tunnel';
      return {kind:label,name:'',profile:value};
    }
    return {kind:scheme.toUpperCase(),name:'',profile:value};
  }
  if(value.startsWith('{')){
    try{
      const data=JSON.parse(value);
      const kind=data.type??data.transport?.type??data.import_type;
      if(typeof kind==='string'&&dnsCarrierKinds.has(kind.toLowerCase()))return {kind:kind.toUpperCase(),name:'',profile:value};
    }catch{}
  }
  if(value.startsWith('ava-core:')){
    try{
      const protocol=JSON.parse(value.slice('ava-core:'.length))?.outbounds?.[0]?.protocol;
      if(typeof protocol==='string')return {kind:protocol==='wireguard'?'WIREGUARD_XRAY':protocol==='shadowsocks'?'SS':protocol.toUpperCase(),name:'',profile:value};
    }catch{}
  }
  if(value.startsWith('ava-outbound:')){
    try{
      const protocol=JSON.parse(value.slice('ava-outbound:'.length))?.protocol;
      if(typeof protocol==='string')return {kind:protocol.toUpperCase(),name:'',profile:value};
    }catch{}
  }
  return undefined;
}
type ExtraBridge = {
  capability(): Promise<boolean>; connect(...args:string[]): Promise<string>; rates?(): Promise<Rate|null>; connectSaved?(profile:string, username:string): Promise<string>;
  status(): Promise<Phase>; disconnect(): Promise<unknown>;
  savedProfileSummary?():Promise<OpenVpnSummary|null>; connectStoredProfile?():Promise<boolean>;
};
const extraNative: Record<ExtraEngine, ExtraBridge | undefined> = {
  openvpn:NativeModules.AvaOpenVpn, sstp:NativeModules.AvaSstp, l2tp:NativeModules.AvaL2tp,
  amneziawg:NativeModules.AvaAmneziaWG, ssh:NativeModules.AvaSshVpn,
};
const initialStates=Object.fromEntries(runtimeEngineIds.map(id=>[id,'unknown'])) as Record<RuntimeEngine,Phase>;
const initialCaps=Object.fromEntries(runtimeEngineIds.map(id=>[id,false])) as Record<RuntimeEngine,boolean>;
const native = {
  ...extraNative,
  localProxy: NativeModules.AvaLocalProxy as undefined|{start(socks:number,http:number):Promise<boolean>;stop():Promise<boolean>;syncEngine?(engine:string|null):Promise<boolean>},
  mmdssh:NativeModules.AvaMmdSsh as undefined|{capability():Promise<boolean>;discoverFingerprint(host:string,port:number):Promise<string>;
    connect(host:string,port:number,username:string,password:string,fingerprint:string):Promise<boolean>;
    status():Promise<Phase>;disconnect():Promise<boolean>;rates():Promise<Rate|null>},
  xray: NativeModules.AvaXray as undefined | {
    rates(): Promise<Rate|null>; restoreSelection(): Promise<StoredSelection|null>; rememberSelection(id:string|null, value:string|null, rows:string|null, selected:number, usage:string|null): Promise<boolean>;
    capability(): Promise<boolean>; parseStandaloneNative?(source:string):Promise<SubscriptionRow|null>; editableProfile(source:string):Promise<string>; fullProfileJson(source:string,options:string):Promise<string|null>; validateProfileEdit(original:string,value:string,name:string,kind:string|null,nativeArgs:boolean):Promise<SubscriptionRow & {source?:string}>; rememberEditedSelection(id:string,source:string,rows:string,index:number,usage:string|null):Promise<boolean>; subscriptionDnsOverrides?(id:string,source:string,rows:string):Promise<SubscriptionRow[]>; rememberDnsEditedSelection(id:string,source:string,rows:string,selected:number,usage:string|null,index:number,originalProfile:string,editedProfile:string,resolverEdited:boolean,transportEdited:boolean):Promise<boolean>; importSubscription(url: string): Promise<{rows:SubscriptionRow[];usage:string|null}>; connect(profile: string, options: string): Promise<string>; probe(profile: string, options: string): Promise<number>; probeConnected(options:string): Promise<number>; nativeProbeIdle?():Promise<boolean>; probeNativeVpn?(options:string):Promise<number>; probeBatch(profiles: string[], options: string): Promise<number[]>; abortColdProbe?():Promise<boolean>; listSaved(): Promise<StoredSource[]>; savedSource(id: string): Promise<string | null>; saveSource(id: string | null, kind: StoredSource['kind'], label: string, value: string): Promise<StoredSource>; deleteSaved(id: string): Promise<boolean>; status(): Promise<Phase>; disconnect(): Promise<boolean>;
  },
  wireguard: NativeModules.AvaWireGuard as undefined | {
    capability(): Promise<boolean>; connect(config: string): Promise<string>; status(): Promise<Phase>; disconnect(): Promise<boolean>;
  },
  anyconnect: NativeModules.AvaAnyConnect as undefined | {
    capability(): Promise<boolean>; connect(server: string, username: string, password: string): Promise<string>; status(): Promise<Phase>; disconnect(): Promise<boolean>;
    rates(): Promise<Rate|null>; remembered(): Promise<RememberedAnyConnect | null>; saveRemembered(server: string, username: string, password: string): Promise<boolean>;
    connectRemembered(server: string, username: string): Promise<string>; forgetRemembered(): Promise<boolean>;
  },
  ikev2: (Platform.OS === "android" && Number(Platform.Version) >= 30 ? NativeModules.AvaIkev2 : undefined) as undefined | {
    capability(): Promise<boolean>; connect(server: string, identity: string, username: string, password: string): Promise<string>; status(): Promise<Phase>; disconnect(): Promise<boolean>; diagnostic?():Promise<string|null>;
  },
};
const readMmdSshRates = () => native.mmdssh?.rates?.() ?? Promise.resolve(null);
const readXrayRates = () => native.xray?.rates?.() ?? Promise.resolve(null);
const readOpenVpnRates = () => native.openvpn?.rates?.() ?? Promise.resolve(null);
const readL2tpRates = () => native.l2tp?.rates?.() ?? Promise.resolve(null);
const readSstpRates = () => native.sstp?.rates?.() ?? Promise.resolve(null);
const readAmneziaRates = () => native.amneziawg?.rates?.() ?? Promise.resolve(null);
const readAnyConnectRates = () => native.anyconnect?.rates?.() ?? Promise.resolve(null);
const phaseLabel: Record<Phase, string> = {
  connected: 'وی‌پی‌ان وصل است',
  connecting: 'در انتظار برقراری اتصال…',
  reconnecting: 'در حال تلاش برای اتصال مجدد…',
  disconnected: 'قطع است',
  failed: 'اتصال برقرار نشد',
  unsupported: 'در این دستگاه در دسترس نیست',
  unknown: 'وضعیت اتصال تأیید نشده',
};
const errors: Record<string, string> = {
  E_AWG_BUSY: 'یه درخواست AmneziaWG هنوز در جریانه.',
  E_AWG_CONFIG: 'کانفیگ AmneziaWG معتبر نیست یا با این هسته سازگار نیست.',
  E_AWG_CONSENT: 'اجازهٔ VPN داده نشد.',
  E_AWG_RUNTIME: 'رابط AmneziaWG آماده نشد.',
  E_OVPN_PROFILE: 'فایل .ovpn یا تنظیمات امنیتی اون در این نسخه پشتیبانی نمی‌شه.',
  E_OVPN_CREDENTIALS: 'نام کاربری و گذرواژه رو کامل وارد کن.',
  E_OVPN_AUTH: 'سرور OpenVPN ورود را رد کرد؛ رمز، وضعیت حساب و محدودیت اتصال را بررسی کن.',
  E_OVPN_CHALLENGE: 'سرور OpenVPN تأیید اضافی خواست که این نسخه پشتیبانی نمی‌کند.',
  E_OVPN_CERT: 'گواهی سرور OpenVPN قابل تأیید نیست.',
  E_OVPN_TIMEOUT: 'مهلت اتصال OpenVPN تموم شد.',
  E_OVPN_CONSENT: 'اجازهٔ VPN داده نشد.',
  E_OVPN_TUN: 'مسیرهای اعلام‌شدهٔ OpenVPN یا رابط تونل پذیرفته نشد.',
  E_L2TP_INPUT: 'آدرس سرور، نام کاربری، گذرواژه و PSK را بررسی کن.',
  E_L2TP_CONSENT: 'اجازهٔ VPN داده نشد.',
  E_L2TP_NETWORK: 'دسترسی به سرور L2TP/IPsec برقرار نشد.',
  E_L2TP_PROPOSAL: 'سرور با تنظیمات رمزنگاری مجاز L2TP/IPsec موافقت نکرد.',
  E_L2TP_AUTH: 'احراز هویت IPsec یا PPP تأیید نشد.',
  E_L2TP_SECURITY: 'کانال رمزگذاری‌شدهٔ L2TP/IPsec قابل تأیید نیست.',
  E_L2TP_START: 'آغاز موتور L2TP/IPsec ناموفق بود.',
  E_L2TP_FAILED: 'مذاکرهٔ L2TP/IPsec کامل نشد.',
  E_L2TP_RUNTIME: 'اتصال رمزگذاری‌شدهٔ L2TP/IPsec برقرار نشد.',
  E_L2TP_TIMEOUT: 'مهلت اتصال L2TP/IPsec تمام شد.',
  E_L2TP_BUSY: 'یک درخواست L2TP/IPsec در جریان است.',
  E_SSTP_TLS: 'گواهی HTTPS سرور SSTP قابل تأیید نیست.',
  E_SSTP_AUTH: 'سرور SSTP اطلاعات ورود را نپذیرفت.',
  E_SSTP_NETWORK: 'دسترسی به سرور SSTP برقرار نشد.',
  E_SSTP_PROTOCOL: 'سرور مذاکرهٔ SSTP یا PPP را کامل نکرد.',
  E_SSTP_ROUTES: 'سرور مسیر یا آدرس لازم برای تونل SSTP را نداد.',
  E_SSTP_INPUT: 'آدرس سرور، نام کاربری و گذرواژهٔ SSTP رو بررسی کن.',
  E_SSTP_CONSENT: 'اجازهٔ VPN داده نشد.',
  E_SSTP_TIMEOUT: 'مهلت اتصال SSTP تموم شد.',
  E_SSH_PROFILE: 'آدرس، اثرانگشت سرور و آدرس TUN یا اطلاعات ورود SSH رو بررسی کن.',
  E_SSH_HOST_KEY: 'اثر انگشت کلید سرور SSH با مقدار واردشده یکی نیست.',
  E_SSH_PRIVATE_KEY: 'کلید خصوصی SSH معتبر نیست یا رمزگذاری‌شده است.',
  E_SSH_TUN_REFUSED: 'سرور کانال TUN رو نپذیرفت؛ تنظیمات PermitTunnel و دسترسی حساب رو بررسی کن.',
  E_SSH_CONSENT: 'اجازهٔ VPN داده نشد.',
  E_SSH_TIMEOUT: 'مهلت اتصال SSH تموم شد.',
  E_OC_INPUT: 'آدرس HTTPS سرور، نام کاربری و گذرواژه را بررسی کنید.',
  E_OC_TLS: 'گواهی یا نام میزبان سرور قابل تأیید نیست.',
  E_OC_AUTH: 'ورود پذیرفته نشد یا سرور مرحلهٔ دیگری از احراز هویت می‌خواهد.',
  E_OC_AUTH_FORM: 'فرم ورود این سرور در پیش‌نمایش AnyConnect پشتیبانی نمی‌شود.',
  E_OC_NETWORK: 'اتصال به سرور AnyConnect برقرار نشد.',
  E_OC_ROUTES: 'تنظیمات IP یا مسیرهای اعلام‌شدهٔ سرور در این نسخه پشتیبانی نمی‌شود.',
  E_OC_CONSENT: 'اجازهٔ VPN داده نشد یا مهلت تأیید تمام شد.',
  E_OC_TIMEOUT: 'مهلت اتصال به سرور AnyConnect تمام شد.',
  E_OC_START: 'آماده‌سازی VPN اندروید انجام نشد.',
  E_OC_CANCELLED: '',
  E_OC_SAVED_ACCESS: 'خواندن یا ذخیرهٔ امن اطلاعات AnyConnect انجام نشد.',
  E_OC_SAVED_MISMATCH: 'اطلاعات ذخیره‌شده برای این آدرس و نام کاربری نیست. رمز را وارد کن.',
  E_SAVED_ACCESS: 'دسترسی به ذخیره‌سازی رمزگذاری‌شده ممکن نبود.',
  E_SAVED_INVALID: 'نام یا محتوای مورد ذخیره معتبر نیست.',
  E_SUB_URL: 'لینک ساب باید با http:// یا https:// شروع شود.',
  E_SUB_HTTP: 'سرور ساب لینک را نپذیرفت. اعتبار لینک را بررسی کنید.',
  E_SUB_TLS: 'اتصال HTTPS به سرور ساب برقرار نشد.',
  E_SUB_NETWORK: 'دسترسی به سرور ساب برقرار نشد.',
  E_SUB_REDIRECT: 'لینک ساب به یک آدرس دیگر هدایت شد. لینک مستقیم HTTP یا HTTPS را بزنید.',
  E_SUB_SIZE: 'فهرست ساب بزرگ‌تر از حد مجاز است.',
  E_SUB_FORMAT: 'قالب ساب پشتیبانی نمی‌شود. لینک خروجی V2Ray یا Xray JSON را امتحان کنید.',
  E_SUB_EMPTY: 'هیچ کانفیگی در این ساب پیدا نشد.',
  E_XRAY_PROFILE: 'نوع لینک یا تنظیمات امنیتی این کانفیگ پشتیبانی نمی‌شود.',
  E_XRAY_LINK: 'هستهٔ Xray نتوانست لینک را بخواند. لینک کامل را بررسی کنید.',
  E_XRAY_SETTINGS: 'لینک خوانده شد، ولی این ترکیب تنظیمات هنوز پشتیبانی نمی‌شود.',
  E_XRAY_OPTIONS: 'تنظیمات شبکه، برنامه‌ها یا قوانین مسیریابی معتبر نیست.',
  E_XRAY_RUNTIME: 'هسته Xray شروع نشد. اگر تکرار شد، برنامه یا گوشی را دوباره راه‌اندازی کنید.',
  E_XRAY_PROXY_PORT: 'یکی از پورت‌های پروکسی محلی در حال استفاده‌ست. در تنظیمات پورت رو تغییر بده و دوباره وصل شو.',
  E_XRAY_PROBE: 'درخواست آزمایشی از این مسیر پاسخ نداد.',
  E_XRAY_PROBE_BUSY: 'برای تست کانفیگ، اول تونل را قطع کنید.',
  E_XRAY_CONSENT: 'اجازهٔ VPN داده نشد یا مهلت تأیید تمام شد.',
  E_CONSENT_DENIED: 'اجازهٔ VPN داده نشد.',
  E_PERMISSION: 'اجازهٔ VPN داده نشد.',
  E_INVALID_CONFIG: 'کانفیگ WireGuard معتبر نیست.',
  E_INVALID_INPUT: 'اطلاعات پروفایل معتبر نیست.',
  E_NOT_SUPPORTED: 'این پروتکل در این دستگاه در دسترس نیست.',
  E_BUSY: 'یک درخواست VPN هنوز در حال انجام است.',
  E_WG_CONFIG: 'کانفیگ WireGuard معتبر نیست.',
  E_WG_BUSY: 'اول VPN فعلی را قطع کنید.',
  E_WG_CONSENT: 'اجازهٔ VPN داده نشد.',
  E_IKEV2_INPUT: 'اطلاعات پروفایل معتبر نیست.',
  E_IKEV2_CONSENT_DENIED: 'اجازهٔ VPN داده نشد.',
  E_IKEV2_CONSENT_TIMEOUT: 'مهلت تأیید VPN تمام شد.',
  E_IKEV2_BUSY: 'یک درخواست VPN هنوز در حال انجام است.',
  E_IKEV2_APP_TRAFFIC: 'IKEv2 اندروید از مسیریابی برنامه‌ها پشتیبانی نمی‌کند؛ همهٔ برنامه‌ها یا پروتکل دیگری را انتخاب کنید.',
  E_IKEV2_CLEANUP: 'حذف پروفایل تأیید نشد؛ در تنظیمات VPN اندروید بررسی کنید.',
};

function Action({ label, onPress, disabled = false, secondary = false, danger = false }: { label: string; onPress: () => void; disabled?: boolean; secondary?: boolean; danger?: boolean }) {
  const styles = React.useContext(VpnStyles);
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({pressed})=>[styles.action, secondary && styles.secondary, danger && styles.dangerAction, pressed && !disabled && styles.pressed, disabled && styles.disabled]}>
    <ControlLabel style={[styles.actionText, secondary && styles.secondaryText, danger && styles.dangerActionText]}>{label}</ControlLabel>
  </Pressable>;
}

const libraryGlyphs = {
  add: 'M12 5v14M5 12h14',
  saved: 'M6 4h12v16l-6-4-6 4z',
  refresh: 'M20 12a8 8 0 1 1-2.1-5.4L21 10m0-5v5h-5',
  latency: 'M3 12h4l3-6 4 12 3-6h4',
  stop: 'M6 6h12v12H6z',
} as const;

function LibraryAction({label,onPress,icon,primary=false,selected=false,danger=false,disabled=false}: {
  label:string;onPress:()=>void;icon:keyof typeof libraryGlyphs;primary?:boolean;selected?:boolean;danger?:boolean;disabled?:boolean;
}) {
  const styles=React.useContext(VpnStyles);
  const active = !danger && (primary || selected);
  return <Pressable accessibilityRole="button" accessibilityState={{disabled,selected}} disabled={disabled}
    onPress={onPress} style={({pressed})=>[styles.libraryControl,active&&styles.libraryControlActive,danger&&styles.dangerAction,
      pressed&&!disabled&&styles.libraryPressed,disabled&&styles.disabled]}>
    <Svg width={16} height={16} viewBox="0 0 24 24" accessible={false}>
      <Path d={libraryGlyphs[icon]} fill="none" stroke={danger?styles.dangerActionText.color:styles.libraryGlyph.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"/>
    </Svg>
    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.84} textBreakStrategy="simple"
      style={[styles.libraryControlLabel,active&&styles.libraryControlActiveLabel,danger&&styles.dangerActionText]}>{label}</Text>
  </Pressable>;
}

export default function VpnWorkspace({ visible = true, onOpenManager, layoutTheme, colorScheme, onSelectTheme, language = 'fa', onSelectLanguage }: { visible?: boolean; onOpenManager: () => void; language?:AppLanguage; onSelectLanguage?:(language:AppLanguage)=>void } & ThemeSettingsProps) {
  const rtl = isRtlLanguage(language);
  const {width:screenWidth,fontScale}=useWindowDimensions();
  const reduce = useReduceMotion();
  const compactToolbar=screenWidth < 420 || fontScale > 1.25;
  const stackLibraryControls=screenWidth<356||fontScale>1.25;
  const [mapBackground,setMapBackground]=useState(true);
  const styles = React.useMemo(() => makeStyles(layoutTheme, colorScheme, rtl, mapBackground), [layoutTheme, colorScheme, rtl, mapBackground]);
  const palette = React.useMemo(()=>getLayoutTokens(layoutTheme, colorScheme),[layoutTheme,colorScheme]);
  const tr = (fa:string,en?:string) => {
    if (language === 'fa') return fa;
    const key=fa.trim();
    const entry=vpnTranslations[key] ?? vpnErrorTranslations[key];
    const value=entry?.[language] ?? entry?.en ?? en ?? fa.trim();
    return (fa.match(/^\s*/)?.[0] ?? '')+value+(fa.match(/\s*$/)?.[0] ?? '');
  };
  const tx = tr;
  const message = (value:string) => tr(value);
  const lookupError = (key:string) => errors[key] ? message(errors[key]) : undefined;
  const locale = formatLocale(language);
  const [swipeRow,setSwipeRow] = useState<{index:number;side:Exclude<RevealSide,null>}|null>(null);
  const [testingEntry,setTestingEntry] = useState<number|null>(null);
  const [connectedEntry,setConnectedEntry] = useState<number|null>(null);
  const [activeLatency,setActiveLatency] = useState<number|'loading'|'unavailable'|null>(null);
  const activeProbeToken = useRef(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'connection' | 'apps' | 'appearance' | 'language' | 'debug'>('connection');
  const [settingsFromUpdate,setSettingsFromUpdate] = useState(false);
  const updates = useAvaAppUpdates(visible);
  // Wait for a successful preference read before making any exit IP request.
  const [exitLocation,setExitLocation]=useState(false);
  const exitLocationEdited=useRef(false);
  const [exitSession,setExitSession]=useState<{engine:RuntimeEngine;id:number;safe:boolean;flag:string|null}|null>(null);
  const exitSequence=useRef(0);
  const [dashboardViewport,setDashboardViewport]=useState(0);
  const [dashboardPreludeHeight,setDashboardPreludeHeight]=useState(0);
  const [dashboardPreludeMeasured,setDashboardPreludeMeasured]=useState(false);
  // Cold entry: cover the initial fallback layout until the locally restored selection
  // and its real prelude/viewport dimensions have been laid out. Do not wait on HTTP.
  const [startupVisible,setStartupVisible]=useState(true);
  const [startupElapsed,setStartupElapsed]=useState(false);
  useEffect(()=>{
    const motion=setTimeout(()=>setStartupElapsed(true),STARTUP_MOTION_MS);
    // Never permanently lock the UI if a native status bridge fails to complete.
    const failsafe=setTimeout(()=>setStartupVisible(false),STARTUP_FAILSAFE_MS);
    return()=>{clearTimeout(motion);clearTimeout(failsafe);};
  },[]);
  useEffect(()=>{
    let live=true;
    void AsyncStorage.multiGet(['avatun.homeMap.v1','avatun.exitLocation.v1']).then(rows=>{
      if(!live)return;
      const saved=new Map(rows);
      const map=saved.get('avatun.homeMap.v1');
      if(map!=null)setMapBackground(map==='1');
      if(!exitLocationEdited.current)setExitLocation(exitLocationPreference(saved.get('avatun.exitLocation.v1')));
    }).catch(()=>undefined);
    return ()=>{live=false;};
  },[]);
  const changeMapBackground=(value:boolean)=>{
    setMapBackground(value);
    void AsyncStorage.setItem('avatun.homeMap.v1',value?'1':'0').catch(()=>undefined);
  };
  const changeExitLocation=(value:boolean)=>{
    exitLocationEdited.current=true;
    setExitLocation(value);
    void AsyncStorage.setItem('avatun.exitLocation.v1',value?'1':'0').catch(()=>undefined);
  };
  const [screen, setScreen] = useState<Screen>('home');
  const [pickingProfile,setPickingProfile]=useState(false);
  const [dnsOrigin,setDnsOrigin]=useState<'add'|'protocols'|'library'>('protocols');
  const [setupOrigin, setSetupOrigin] = useState<SetupOrigin>('home');
  const [mmdOpenVpnDraft,setMmdOpenVpnDraft]=useState<{config:string;username:string;tryId:number}|null>(null);
  const draftSequence=useRef(0);
  const [selectedBeforeAttempt,setSelectedBeforeAttempt]=useState<RuntimeEngine|null>(null);
  const [mmdConnected,setMmdConnected]=useState<{target:RuntimeEngine;name:string;row:SubscriptionRow}|null>(null);
  const go = (next: Screen) => {
    Keyboard.dismiss();
    setSwipeRow(null);
    if(next!=='library')setPickingProfile(false);
    setScreen(next);
    requestAnimationFrame(() => viewport.current?.scrollTo({y:0,animated:false}));
  };
  const backFromSetup = () => {if(mmdOpenVpnDraft){setMmdOpenVpnDraft(null);setEngine('xray');} go(setupOrigin);};
  const [ocEditOpen,setOcEditOpen] = useState(false);
  const [qrOutput,setQrOutput] = useState<XrayQrOutput|null>(null);
  const [qrBusy,setQrBusy] = useState(false);
  const [qrNotice,setQrNotice] = useState<{text:string;error?:boolean}|null>(null);
  const settingsButton = <Pressable accessibilityRole="button" accessibilityLabel={tr("تنظیمات برنامه")} onPress={() => { Keyboard.dismiss(); setSettingsOpen(true); }} style={({pressed})=>[styles.compact,pressed&&styles.pressed]}>{compactToolbar ? <Svg width={19} height={19} viewBox="0 0 24 24" accessible={false}><Path d="M4 7h16M4 17h16m-11-3v6m6-16v6" stroke={palette.ink} fill="none" strokeWidth={2} strokeLinecap="round"/></Svg> : <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={styles.compactText}>{tr("تنظیمات")}</Text>}</Pressable>;
  const viewport = useRef<ScrollView>(null);
  const [cap, setCap] = useState<Record<RuntimeEngine, boolean>>(initialCaps);
  const [checking, setChecking] = useState(true);
  // Two frames allow native layout to apply the measured size before the cover leaves.
  useEffect(()=>{
    if(!startupVisible||!startupLayoutReady({elapsed:startupElapsed,checking,home:screen==='home',viewport:dashboardViewport,preludeMeasured:dashboardPreludeMeasured}))return;
    let next=0;
    const first=requestAnimationFrame(()=>{next=requestAnimationFrame(()=>setStartupVisible(false));});
    return()=>{cancelAnimationFrame(first);if(next)cancelAnimationFrame(next);};
  },[startupVisible,startupElapsed,checking,screen,dashboardViewport,dashboardPreludeMeasured]);
  const [engine, setEngine] = useState<Engine>('wireguard');
  const [states, setStates] = useState<Record<RuntimeEngine, Phase>>(initialStates);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [debugNativeError,setDebugNativeError]=useState<{code:string;at:number}|null>(null);
  const [debugAccount,setDebugAccount]=useState<{engine:RuntimeEngine;url:string}|null>(null);
  const lock = useRef(false);
  const visibleRef = useRef(visible);
  useEffect(() => {visibleRef.current = visible;},[visible]);
  const recentlySubmitted = useRef<Attempt<RuntimeEngine>|null>(null);
  const [profile, setProfile] = useState('');
  const [source, setSource] = useState<'subscription' | 'single'>('subscription');
  const [rows, setRows] = useState<SubscriptionRow[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [selectedNative,setSelectedNative]=useState<number|null>(null);
  const [visibleRows, setVisibleRows] = useState(35);
  const [loadingSub, setLoadingSub] = useState(false);
  const [quickInput,setQuickInput]=useState('');
  const [quickReturn,setQuickReturn]=useState<'home'|'subscriptions'>('home');
  const [visibleSubscriptions,setVisibleSubscriptions]=useState(40);
  const [storedAccount,setStoredAccount]=useState<{id:string;url:string;label:string}|null>(null);
  useEffect(()=>{if(!visible||screen!=='subscriptions')setStoredAccount(null);},[visible,screen]);
  useEffect(()=>{if(!visible||screen!=='add')setQuickInput('');},[visible,screen]);
  const {options,localProxy,appTrafficReady,flushAppTraffic} = useXraySettings();
  const [sort, setSort] = useState<'original' | 'name' | 'delay'>('original');
  const [refetchUrl, setRefetchUrl] = useState('');
  const [usage,setUsage]=useState<{url:string;value:string}|null>(null);
  const ordinaryUsage=useOrdinaryUsageRefresh(source==='subscription'&&!isAvaIssuedLink(refetchUrl)?refetchUrl:'',
    usage?.url===refetchUrl?usage.value:null,visible&&screen==='home');
  const [savedOpen, setSavedOpen] = useState(false);
  const [saved, setSaved] = useState<StoredSource[]>([]);
  const [activeSaved, setActiveSaved] = useState<string | null>(null);
  const [savedBusy, setSavedBusy] = useState(false);
  const [draft, setDraft] = useState<{id: string | null; kind: StoredSource['kind']; label: string; value: string} | null>(null);
  type ConfigEdit = {type:'single';item:StoredSource;original:string;label:string;value:string;fullMode?:boolean;dnsDraft?:DnsResolverDraft} |
    {type:'subscription';index:number;id:string;url:string;row:SubscriptionRow;original:string;label:string;value:string;args?:string[];fullMode?:boolean;dnsDraft?:DnsResolverDraft};
  const [configEdit,setConfigEdit]=useState<ConfigEdit|null>(null);
  const [configEditError,setConfigEditError]=useState('');

  const [bulkResultsCurrent, setBulkResultsCurrent] = useState(false);
  const probeBulk = useXrayBulkProbe(native.xray ? native.xray.probeBatch.bind(native.xray) : null, native.xray?.abortColdProbe?.bind(native.xray));
  const [delays, setDelays] = useState<Record<number, number | null>>({});
  const [probeFeedback, setProbeFeedback] = useState<{entry?: number; text: string} | null>(null);
  const [probeDelay, setProbeDelay] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const selectedProfile = selected === null ? null : rows[selected]?.profile;
  const [server, setServer] = useState('');
  const [identity, setIdentity] = useState('');
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [ocServer, setOcServer] = useState('');
  const [ocUsername, setOcUsername] = useState('');
  const [ocSecret, setOcSecret] = useState('');
  const [ocRemembered, setOcRemembered] = useState<RememberedAnyConnect | null>(null);
  const [ocNotice, setOcNotice] = useState('');
  const [savedOvpn,setSavedOvpn]=useState<OpenVpnSummary|null>(null);
  const ovpnReads=useRef(0);
  const refreshSavedOvpn=async()=>{
    const check=++ovpnReads.current;
    try {
      const current=await extraNative.openvpn?.savedProfileSummary?.();
      if(check===ovpnReads.current) setSavedOvpn(current??null);
    } catch { if(check===ovpnReads.current) setSavedOvpn(null); }
  };
  useEffect(()=>{
    if(!visible) return;
    void refreshSavedOvpn();
    return ()=>{++ovpnReads.current;};
  },[visible,screen]);
  const canUseSavedOc = !!ocRemembered && ocRemembered.server === ocServer.trim() && ocRemembered.username === ocUsername.trim();

  useEffect(() => {
    if (!native.anyconnect) return;
    let active = true;
    native.anyconnect.remembered().then(remembered => {
      if (!active) return;
      setOcRemembered(remembered);
      if (remembered) {
        setOcServer(current => current || remembered.server);
        setOcUsername(current => current || remembered.username);
      }
    }).catch(() => { if (active) setOcNotice(message(errors.E_OC_SAVED_ACCESS)); });
    return () => { active = false; };
  }, []);


  const fetchStatuses = async () => {
    const status = await Promise.all(runtimeEngineIds.map(async id => {
      try {
        const reported = native[id] ? await native[id]!.status() : 'unsupported';
        return Object.prototype.hasOwnProperty.call(phaseLabel, reported) ? reported : 'unknown';
      } catch { return 'unknown'; }
    }));
    const next=Object.fromEntries(runtimeEngineIds.map((id, i) => [id, status[i]])) as Record<RuntimeEngine, Phase>;
    recentlySubmitted.current=awaitingVpn(recentlySubmitted.current,next,Date.now());
    return next;
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      setChecking(true);
      const isAvailable = async (id: RuntimeEngine) => { try { return !!(await native[id]?.capability()); } catch { return false; } };
      const flags = await Promise.all(runtimeEngineIds.map(isAvailable));
      const available = Object.fromEntries(runtimeEngineIds.map((id, i) => [id, flags[i]])) as Record<RuntimeEngine, boolean>;
      if (!active) return;
      setCap(available);
      const [next, restored] = await Promise.all([fetchStatuses(),
        native.xray ? native.xray.restoreSelection().catch(() => null) : null]);
      if (!active) return;
      setStates(next);
      let restoredEngine:Engine|undefined;
      if (restored) {
        setActiveSaved(restored.id);
        setSaved([restored]);
        setSource(restored.kind === 'subscription' ? 'subscription' : 'single');
        if (restored.kind === 'subscription') {
          setRows(restored.rows); setRefetchUrl(restored.value);
          const chosen=selectSubscriptionDefault(restored.rows,available,{index:restored.selected});
          setSelected(chosen?.engine==='xray'?chosen.index:null);
          setSelectedNative(chosen&&chosen.engine!=='xray'?chosen.index:null);
          if(chosen)restoredEngine=selectableUiEngine(chosen.engine);
          setUsage(restored.usage?{url:restored.value,value:restored.usage}:null);
        } else {
          const nativeRow=await native.xray?.parseStandaloneNative?.(restored.value).catch(()=>null);
          if(!active)return;
          if(nativeRow){
            const dnsEndpoint=smartDnsEndpoint(nativeRow);
            setRows([nativeRow]);setSelected(null);setSelectedNative(dnsEndpoint||telegramProxyLink(nativeRow)?null:0);setProfile('');
            if(dnsEndpoint){setDnsDraft(dnsEndpoint);if(!runtimeEngineIds.some(id=>['connected','connecting','reconnecting'].includes(next[id])))go('dns');}
            else if(telegramProxyLink(nativeRow)&&!runtimeEngineIds.some(id=>['connected','connecting','reconnecting'].includes(next[id])))go('library');
            const target=subscriptionNativeEngine(nativeRow);
            if(target)restoredEngine=selectableUiEngine(target);
          }else {setProfile(restored.value);setSelectedNative(null);}
        }
      }
      setEngine(engineIds.find(id => next[id] === 'connected' || next[id] === 'connecting' || next[id] === 'reconnecting') ?? restoredEngine ?? engineIds.find(id => available[id]) ?? 'xray');
      setChecking(false);
    };
    void init();
    let inPoll = false;
    const sameStates = (prev: Record<RuntimeEngine, Phase>, next: Record<RuntimeEngine, Phase>) =>
      (Object.keys(next) as RuntimeEngine[]).every(key => prev[key] === next[key]);
    const poll = async () => {
      if (inPoll || lock.current || !visibleRef.current || AppState.currentState !== 'active') return;
      inPoll = true;
      try {
        const next = await fetchStatuses();
        if (active && !lock.current) setStates(prev => sameStates(prev, next) ? prev : next);
      } finally { inPoll = false; }
    };
    const id = setInterval(() => void poll(), 2300);
    const app = AppState.addEventListener('change', state => { if (state === 'active') void poll(); });
    return () => { active = false; clearInterval(id); app.remove(); };
  }, []);

  useEffect(() => {
    if (!visible) return;
    let active=true;
    void fetchStatuses().then(next => {
      if (active && !lock.current) setStates(prev => (Object.keys(next) as RuntimeEngine[]).every(k => prev[k] === next[k]) ? prev : next);
    });
    return () => {active=false;};
  },[visible]);

  const [dns,setDns]=useState(initialDns);
  const [dnsDraft,setDnsDraft]=useState('');
  const sameDns = (prev: typeof initialDns, next: typeof initialDns) =>
    prev.phase === next.phase && prev.resolver === next.resolver && prev.failure === next.failure && prev.supported === next.supported;
  const dnsPollInFlight = useRef(false);
  const refreshDns=async(allowBackground=false)=> {
    if(dnsPollInFlight.current || (!allowBackground && AppState.currentState !== 'active')) return;
    dnsPollInFlight.current = true;
    try {
      const current=await dnsNative?.dnsVpnStatus().catch(()=>null);
      if(current) {
        setDns(prev => sameDns(prev, current) ? prev : current);
        if(current.resolver && (current.phase === 'connected' || current.phase === 'connecting' || current.phase === 'stopping')) {
          setDnsDraft(prev => prev === current.resolver ? prev : current.resolver!);
        }
      }
    } finally { dnsPollInFlight.current = false; }
  };
  useEffect(()=>{
    if(!visible) return;
    void refreshDns(true);
    const id=setInterval(()=>void refreshDns(),1500);
    const sub=AppState.addEventListener('change',state=>{if(state==='active') void refreshDns(true);});
    return ()=>{clearInterval(id);sub.remove();};
  },[visible]);
  const dnsLive=dns.phase==='connected'||dns.phase==='connecting'||dns.phase==='stopping';
  const toggleDns=async(ip:string)=>{
    if(!dnsNative||lock.current) throw {code:'busy'};
    lock.current=true;setPending(true);setError('');Keyboard.dismiss();
    try {
      const state=await dnsNative.dnsVpnStatus();
      if(state.phase==='connected') await dnsNative.stopDnsVpn();
      else {
        const statesNow=await fetchStatuses();
        if(recentlySubmitted.current||runtimeEngineIds.some(id=>['connected','connecting','reconnecting'].includes(statesNow[id]))) throw {code:'busy'};
        await dnsNative.startDnsVpn(ip);
        quickVpn?.recordQuickVpn?.('dns', ip, null);
      }
    } finally {await refreshDns(true);lock.current=false;setPending(false);}
  };
  const activeEngine = runtimeEngineIds.find(id => states[id] === 'connected' || states[id] === 'connecting' || states[id] === 'reconnecting');
  const localProxyConnected = !!activeEngine && states[activeEngine] === 'connected';
  useEffect(()=>{
    if(checking)return;
    if(native.localProxy?.syncEngine){
      // Native controller owns the verified VPN lease. Xray retains its own
      // loopback inbounds, while optional LAN traffic uses the actual TUN.
      void native.localProxy.syncEngine(localProxyConnected&&activeEngine&&localProxy.enabled?activeEngine:null).catch(()=>undefined);
    }else if(localProxyConnected&&activeEngine&&activeEngine!=='xray'&&localProxy.enabled){
      void native.localProxy?.start(localProxy.socks,localProxy.http).catch(()=>setError(tr("VPN وصل شد، ولی شروع پروکسی محلی ناموفق بود. پورت‌ها را بررسی کن.","VPN connected, but the local proxy could not start. Check its ports.")));
    }else{
      void native.localProxy?.stop().catch(()=>undefined);
    }
  },[checking,activeEngine,localProxyConnected,localProxy.enabled,localProxy.lan,localProxy.socks,localProxy.http]);
  const refreshActiveLatency = async () => {
    const bridge = native.xray;
    const opts = options();
    if (!bridge || !opts || activeEngine !== 'xray' || states.xray !== 'connected') return;
    const token = ++activeProbeToken.current;
    setActiveLatency('loading');
    try {
      const ms = await bridge.probeConnected(opts);
      if (token === activeProbeToken.current) setActiveLatency(Number.isFinite(ms) && ms >= 0 ? ms : 'unavailable');
    } catch { if (token === activeProbeToken.current) setActiveLatency('unavailable'); }
  };
  useEffect(() => {
    if (visible && screen === 'home' && activeEngine === 'xray' && states.xray === 'connected' && !pending) {
      void refreshActiveLatency();
    } else {
      ++activeProbeToken.current;
      setActiveLatency(null);
    }
    return () => { ++activeProbeToken.current; };
  },[visible,screen,activeEngine,states.xray,pending,connectedEntry]);

  const openManager = () => {
    if (lock.current || checking || probeBulk.running || savedBusy) return;
    setError('');
    onOpenManager();
  };
  const keepSelection = async (id:string|null, value:string|null, entries:SubscriptionRow[]|null = null, index:number|null = null, header:string|null=usage?.url===value?usage.value:null) => {
    if (!native.xray) return;
    try {
      let payload = entries === null ? null : JSON.stringify(entries);
      if(id&&value&&payload&&entries?.some(row=>row.localEdit)){
        if(!await native.xray.rememberEditedSelection(id,value,payload,index??-1,header))throw new Error();
        return;
      }
      let chosen = index ?? -1;
      // Very large subscriptions retain the chosen route, with an explicit refresh available for the full list.
      if (payload && payload.length > 450000) {
        const chosenRow = index === null ? null : entries?.[index];
        const keep=!!(chosenRow?.profile||chosenRow?.nativeConfig);
        payload = keep ? JSON.stringify([chosenRow]) : '[]';
        chosen = keep ? 0 : -1;
      }
      if (!await native.xray.rememberSelection(id,value,payload,chosen,header)) throw new Error();
    } catch { setError(tr("ذخیرهٔ انتخاب فعلی انجام نشد؛ خود لینک‌های ذخیره‌شده پاک نشدن.")); }
  };
  const importSubscription = async (urlOverride?: string, knownId?: string, afterScan=false):Promise<AvaImportResult> => {
    const input = (urlOverride ?? profile).trim();
    if (lock.current || probeBulk.running || !native.xray || !input)
      return {ok:false,error:tx('دریافت ساب در حال حاضر ممکن نیست.','Subscription import is not available right now.')};
    if (!/^https?:\/\//i.test(input)) {
      const error=message(errors.E_SUB_URL);setError(error);return {ok:false,error};
    }
    lock.current = true;
    setLoadingSub(true); setError(''); Keyboard.dismiss();
    try {
      let {rows:loaded,usage:header} = await native.xray.importSubscription(input);
      let preferred = knownId || (input === refetchUrl ? activeSaved : null);
      if(!preferred){
        try {
          const label=nextSubscriptionLabel();
          preferred=(await native.xray.saveSource(null,'subscription',label,input)).id;
          void native.xray.listSaved().then(setSaved).catch(()=>undefined);
        } catch {
          const error=tr("فهرست دریافت شد، ولی ساب ذخیره نشد.");
          setError(error);
          return {ok:false,error};
        }
      }
      if(preferred&&native.xray.subscriptionDnsOverrides)loaded=await native.xray.subscriptionDnsOverrides(preferred,input,JSON.stringify(loaded));
      setSwipeRow(null);
      setRows(loaded);
      setProbeFeedback(null);
      setDelays({});
      setBulkResultsCurrent(false);
      setActiveSaved(preferred);
      setRefetchUrl(input);
      setUsage(header?{url:input,value:header}:null);
      setSource('subscription');
      const same=input===refetchUrl;
      const previous=same?rows[selectedNative??selected??-1]:undefined;
      let refreshedIndex=-1;
      if(previous?.dnsResolverKey){
        const matches=loaded.map((row,i)=>row.dnsResolverKey===previous.dnsResolverKey?i:-1).filter(i=>i>=0);
        if(matches.length===1)refreshedIndex=matches[0];
      }
      if(refreshedIndex<0&&previous?.localEditKey){
        const matching=await Promise.all(loaded.map(async(row,i)=>row.kind===previous.kind&&
          await quickFingerprint(JSON.stringify([row.kind,row.name,row.profile,row.nativeConfig??null]))===previous.localEditKey?i:-1));
        const indexes=matching.filter(i=>i>=0);
        if(indexes.length===1)refreshedIndex=indexes[0];
      }
      const chosen=selectSubscriptionDefault(loaded,cap,refreshedIndex>=0?{index:refreshedIndex}:same?{
        profile:selectedProfile,row:selectedNative===null?null:rows[selectedNative],index:selectedNative??selected,
      }:undefined);
      setSelected(chosen?.engine==='xray'?chosen.index:null);
      setSelectedNative(chosen&&chosen.engine!=='xray'?chosen.index:null);
      if (preferred) await keepSelection(preferred,input,loaded,chosen?.index??null,header);
      setVisibleRows(35);
      setProfile('');
      const sessionBusy=!!activeEngine||dnsLive||!!recentlySubmitted.current;
      if(!sessionBusy){
        setMmdConnected(null);
        setMmdOpenVpnDraft(null);
        if(chosen)setEngine(selectableUiEngine(chosen.engine));
      }
      if(!sessionBusy&&chosen&&chosen.engine!=='xray')go('home');
      else if(!chosen){setPickingProfile(true);go('library');}
      else go(afterScan&&isAvaServiceLink(input)&&!loaded.some(row=>row.nativeConfig)?'home':'library');
      return {ok:true};
    } catch (reason) {
      const code = (reason as {code?: string})?.code || '';
      const error=hwidErrorMessage(code,language)??(code==='E_MMD_DOWNLOAD'
        ?tx('برخی کانفیگ‌های MMD از سرور نرسیدند؛ فهرست قبلی دست‌نخورده ماند.',
            'Some MMD profiles did not download. Your previous profile list was kept.')
        : code==='E_SUB_UPSTREAM'
        ?tx('سرور اشتراک موقتاً نتوانست کانفیگ‌ها را تحویل دهد. دوباره امتحان کن.',
            'The subscription server could not deliver the profiles. Try again shortly.')
        : code==='E_SUB_NOT_FOUND'
        ?tx('لینک ساب در سرور در دسترس نیست؛ اعتبار یا فعال‌بودن اشتراک را بررسی کن.',
            'The subscription link is unavailable. Check that the subscription is active.')
        :lookupError(code)||message(errors.E_SUB_NETWORK));
      setError(error);
      return {ok:false,error};
    } finally { lock.current = false; setLoadingSub(false); }
  };
  useEffect(() => {
    if (!visible) return;
    const event = BackHandler.addEventListener('hardwareBackPress', () => {
      if (lock.current || checking || probeBulk.running || savedBusy) return true;
      if (screen !== 'home') {
        if(screen==='setup')backFromSetup();
        else if(screen==='add'){setQuickInput('');setQrNotice(null);setError('');go(quickReturn);}
        else if(screen==='subscriptions'&&draft){setDraft(null);setError('');}
        else if(screen==='subscriptions'&&storedAccount){setStoredAccount(null);setError('');}
        else {setDraft(null);setQrNotice(null);go(screen === 'dns' && !dnsLive ? dnsOrigin : 'home');}
        return true;
      }
      return false;
    });
    return () => event.remove();
  }, [visible, checking, activeEngine, dnsLive, dnsOrigin, screen, setupOrigin, savedBusy, probeBulk.running, quickReturn, draft, storedAccount]);

  const loadSaved = async (showPanel=true) => {
    if (!native.xray || savedBusy) return;
    if(showPanel)setSavedOpen(true); setSavedBusy(true); setError('');
    try { setSaved(await native.xray.listSaved()); }
    catch { setError(message(errors.E_SAVED_ACCESS)); }
    finally { setSavedBusy(false); }
  };
  const openSingleEditor=async(item:StoredSource)=>{
    if(lock.current||savedBusy||probeBulk.running||!native.xray||configEdit)return;
    if(liveConnection&&item.id===activeSaved){Alert.alert(tx('ابتدا VPN را قطع کن.','Disconnect the VPN first.'));return;}
    setSavedBusy(true);setConfigEditError('');
    try{
      const original=await native.xray.savedSource(item.id);
      if(!original)throw new Error();
      const value=await native.xray.editableProfile(original);
      setConfigEdit({type:'single',item,original,label:item.label,value,fullMode:original.startsWith('ava-core:'),dnsDraft:dnsResolverDraft(value)});
    }catch{setError(message(errors.E_SAVED_ACCESS));}
    finally{setSavedBusy(false);}
  };
  const openRowEditor=async(index:number)=>{
    const row=rows[index];
    if(!row||row.kind==='INFO'||inFlight||configEdit||!native.xray)return;
    if(liveConnection){Alert.alert(tx('ابتدا VPN را قطع کن.','Disconnect the VPN first.'));return;}
    if(source==='single'){
      const item=saved.find(item=>item.id===activeSaved);
      if(item)await openSingleEditor(item);
      return;
    }
    if(!activeSaved||!refetchUrl||(!row.profile&&!row.nativeConfig)){
      Alert.alert(tx('اطلاعات قابل ویرایش در این کانفیگ وجود ندارد.','This profile has no editable connection settings.'));return;
    }
    setSwipeRow(null);setSavedBusy(true);setConfigEditError('');
    try{
      const original=row.profile??row.nativeConfig!;
      const args=row.nativeConfig?JSON.parse(row.nativeConfig) as string[]:undefined;
      const value=args?original:await native.xray.editableProfile(original);
      setConfigEdit({type:'subscription',index,id:activeSaved,url:refetchUrl,row,original,
        label:subscriptionConfigLabel(row)||row.name,value,args,fullMode:original.startsWith("ava-core:"),dnsDraft:args?undefined:dnsResolverDraft(value)});
    }catch{setError(message(errors.E_SAVED_ACCESS));}
    finally{setSavedBusy(false);}
  };
  const openFullConfig=async()=>{
    const edit=configEdit;
    if(!edit||edit.fullMode||savedBusy||!native.xray||edit.type==='subscription'&&edit.args)return;
    const opts=options();
    if(!opts){setConfigEditError(tx('تنظیمات اتصال معتبر نیست.','Connection settings are invalid.'));return;}
    setSavedBusy(true);setConfigEditError('');Keyboard.dismiss();
    try{
      // Convert the current draft, not a stale copy of the saved URI.
      const checked=await native.xray.validateProfileEdit(edit.original,edit.value,edit.label,edit.type==='subscription'?edit.row.kind:null,false);
      const full=await native.xray.fullProfileJson(checked.profile??checked.source??edit.original,opts);
      if(!full){setConfigEditError(tx('این کانفیگ از هسته مستقل استفاده می‌کند و JSON کامل Xray ندارد.','This profile uses an independent core and has no full Xray JSON.'));return;}
      setConfigEdit({...edit,value:full,fullMode:true});
    }catch{setConfigEditError(tx('ساخت JSON کامل انجام نشد. کانفیگ را بررسی کن.','Could not generate full JSON. Check the profile.'));}
    finally{setSavedBusy(false);}
  };
  const saveConfigEdit=async()=>{
    const edit=configEdit;
    if(!edit||!native.xray||lock.current||savedBusy||probeBulk.running||liveConnection&&(edit.type==="subscription"||edit.item.id===activeSaved))return;
    setSavedBusy(true);setConfigEditError('');Keyboard.dismiss();
    try{
      const editedValue=edit.dnsDraft?applyDnsResolverDraft(edit.value,edit.dnsDraft):edit.value;
      if(edit.fullMode){const json=JSON.parse(editedValue);if(!Array.isArray(json?.inbounds)||!Array.isArray(json?.outbounds))throw new Error();}
      if(edit.type==='subscription'){
        if(activeSaved!==edit.id||refetchUrl!==edit.url||rows[edit.index]!==edit.row)throw new Error();
        const checked=await native.xray.validateProfileEdit(edit.original,edit.args?JSON.stringify(edit.args):editedValue,edit.label,edit.row.kind,!!edit.args);
        const {source:ignored,...row}=checked;
        if(edit.row.dnsResolverKey)row.dnsResolverKey=edit.row.dnsResolverKey;
        row.localEditKey=edit.row.localEditKey??await quickFingerprint(JSON.stringify([edit.row.kind,edit.row.name,edit.row.profile,edit.row.nativeConfig??null]));
        const next=rows.map((entry,i)=>i===edit.index?row:entry);
        const current=selectedNative??selected;
        // Other edits reset on refresh. The independent DNS resolver choice persists.
        const payload=JSON.stringify(next);
        const header=usage?.url===edit.url?usage.value:null;
        const persisted=edit.dnsDraft&&row.profile&&edit.row.profile
          ?await native.xray.rememberDnsEditedSelection(edit.id,edit.url,payload,current??-1,header,edit.index,edit.row.profile,row.profile,edit.dnsDraft.dirty,edit.dnsDraft.transportDirty)
          :await native.xray.rememberEditedSelection(edit.id,edit.url,payload,current??-1,header);
        if(!persisted)throw new Error();
        const committedRows=edit.dnsDraft&&native.xray.subscriptionDnsOverrides?await native.xray.subscriptionDnsOverrides(edit.id,edit.url,JSON.stringify(next)):next;
        setRows(committedRows);setDelays(old=>{const copy={...old};delete copy[edit.index];return copy;});
        setBulkResultsCurrent(false);setProbeDelay(null);setProbeFeedback(null);setMmdConnected(null);setMmdOpenVpnDraft(null);
        setError('');
      }else{
        const checked=await native.xray.validateProfileEdit(edit.original,editedValue,edit.label,null,false);
        const value=checked.source;
        if(!value)throw new Error();
        const item=await native.xray.saveSource(edit.item.id,'profile',checked.name,value);
        setSaved(await native.xray.listSaved());
        if(item.id===activeSaved){
          const {source:ignored,...row}=checked;
          setSource('single');setRefetchUrl('');setUsage(null);setSelected(null);setProbeDelay(null);setProbeFeedback(null);setMmdConnected(null);setMmdOpenVpnDraft(null);
          if(row.nativeConfig){setRows([row]);setProfile('');setSelectedNative(smartDnsEndpoint(row)||telegramProxyLink(row)?null:0);
            const target=subscriptionNativeEngine(row);if(target)setEngine(selectableUiEngine(target));
          }else{setRows([]);setProfile(value);setSelectedNative(null);setEngine('xray');}
          await keepSelection(item.id,value);
        }
      }
      setConfigEdit(null);
    }catch{setConfigEditError(tx('کانفیگ معتبر نیست یا ذخیره انجام نشد. تنظیمات را بررسی کن.','Invalid configuration or save failed. Check the settings.'));}
    finally{setSavedBusy(false);}
  };

  const openSaved = async (item: StoredSource, edit = false, force = false) => {
    if(edit&&item.kind==='profile'){await openSingleEditor(item);return;}
    if (lock.current || savedBusy || probeBulk.running || draft || !native.xray ||
        screen==='subscriptions' && liveConnection && (!edit || item.id===activeSaved)) return;
    setSavedBusy(true); setError('');
    try {
      const value = await native.xray.savedSource(item.id);
      if (!value) throw new Error('not found');
      if (edit) setDraft({...item, label:screen==='subscriptions'?subscriptionName(item.label):item.label, value});
      else if (item.kind === 'subscription') {
        if (!force && item.id === activeSaved && value === refetchUrl && rows.length) {
          setSavedOpen(false);if(screen==='subscriptions'){
            if(selectedNative!==null){setPickingProfile(true);go('library');}
            else {setEngine('xray');go('library');}
          }return;
        }
        setSavedOpen(false);
        await importSubscription(value, item.id);
      } else {
        const nativeRow=await native.xray.parseStandaloneNative?.(value);
        setSource('single');setRefetchUrl('');setActiveSaved(item.id);setProbeDelay(null);setProbeFeedback(null);setSavedOpen(false);
        setSelected(null);setUsage(null);setMmdConnected(null);
        if(nativeRow){
          setRows([nativeRow]);setSelectedNative(smartDnsEndpoint(nativeRow)||telegramProxyLink(nativeRow)?null:0);setProfile('');
          const target=subscriptionNativeEngine(nativeRow);
          if(target)setEngine(selectableUiEngine(target));
        }else{setRows([]);setSelectedNative(null);setProfile(value);setEngine('xray');}
        const dnsEndpoint=nativeRow&&smartDnsEndpoint(nativeRow);if(dnsEndpoint){setDnsDraft(dnsEndpoint);setDnsOrigin('add');go('dns');}else if(nativeRow&&telegramProxyLink(nativeRow))go('library');else go('home');await keepSelection(item.id,value);
      }
    } catch { setError(message(errors.E_SAVED_ACCESS)); }
    finally { setSavedBusy(false); }
  };
  const saveDraft = async () => {
    if (lock.current || savedBusy || !draft || !native.xray || !draft.label.trim() || !draft.value.trim() ||
        screen==='subscriptions' && liveConnection && draft.id===activeSaved) return;
    const edited=screen==='subscriptions'?classifyQuickImport(draft.value):null;
    if (screen==='subscriptions' && edited?.kind!=='subscription') {
      setError(tx('لینک HTTP/HTTPS اشتراک معتبر نیست.','Enter a valid HTTP or HTTPS subscription link.'));return;
    }
    const value=edited?.value??draft.value.trim();
    setSavedBusy(true); setError(''); Keyboard.dismiss();
    try {
      const item = await native.xray.saveSource(draft.id, draft.kind, draft.label.trim(), value);
      // The same local ID can be reused for a different account URL.
      setPanelNames(old=>{if(!old[item.id])return old;const next={...old};delete next[item.id];return next;});
      setSaved(await native.xray.listSaved());
      if (draft.kind === 'subscription' && item.id === activeSaved && value !== refetchUrl) {
        setRefetchUrl(value); setRows([]); setSelected(null); setDelays({}); setBulkResultsCurrent(false);
        await keepSelection(item.id,value,[]);
      }
      if (draft.kind === 'profile' && (item.id === activeSaved || (!draft.id && source === 'single'))) {
        const nativeRow=await native.xray.parseStandaloneNative?.(draft.value.trim());
        setActiveSaved(item.id);setProbeDelay(null);setSource('single');setRefetchUrl('');setSelected(null);setUsage(null);setMmdConnected(null);
        if(nativeRow){
          setRows([nativeRow]);setSelectedNative(smartDnsEndpoint(nativeRow)||telegramProxyLink(nativeRow)?null:0);setProfile('');
          const target=subscriptionNativeEngine(nativeRow);
          if(target)setEngine(selectableUiEngine(target));
        }else{setRows([]);setSelectedNative(null);setProfile(draft.value.trim());setEngine('xray');}
        await keepSelection(item.id,draft.value.trim());
      }
      setDraft(null);
    } catch (reason) { setError(lookupError((reason as {code?: string})?.code || '') || message(errors.E_SAVED_ACCESS)); }
    finally { setSavedBusy(false); }
  };
  const deleteSaved = (item: StoredSource) => {
    if (lock.current || savedBusy || probeBulk.running || draft || !native.xray ||
        screen==='subscriptions' && liveConnection && item.id===activeSaved) return;
    Alert.alert(tr("حذف مورد ذخیره‌شده؟"), item.label, [
      {text:tr("انصراف"),style:'cancel'},
      {text:tr("حذف"),style:'destructive', onPress: () => { void (async () => {
        if (lock.current || recentlySubmitted.current && item.id===activeSaved) return;
        setSavedBusy(true); setError('');
        try {
          await native.xray!.deleteSaved(item.id);
          setSaved(await native.xray!.listSaved());
          if (item.id === activeSaved) {
            setActiveSaved(null); setProfile(''); setRefetchUrl(''); setRows([]); setSelected(null); setSelectedNative(null); setDelays({}); setBulkResultsCurrent(false);
          }
        } catch { setError(message(errors.E_SAVED_ACCESS)); }
        finally { setSavedBusy(false); }
      })(); }},
    ]);
  };
  const scanQr = async (fromImage = false) => {
    if (lock.current || savedBusy || draft || probeBulk.running || !nativeQr) return;
    if (fromImage && !nativeQr.scanImage) return;
    lock.current = true;
    setQrBusy(true);
    setQrNotice(null);
    Keyboard.dismiss();
    let avaScanned='';
    try {
      const raw = fromImage ? await nativeQr.scanImage!() : await nativeQr.scan();
      if (raw === null) return;
      if(screen==='add'){
        const candidate=classifyQuickImport(raw);
        if(candidate){setQuickInput(candidate.value);setError('');}
        else setQrNotice({text:tx('QR لینک اشتراک یا کانفیگ سازگار نداره.','This QR does not contain a compatible link or profile.'),error:true});
        return;
      }
      const parsed = classifyXrayQr(raw);
      if (!parsed) {
        setQrNotice({text:tr("این QR لینک HTTP/HTTPS ساب یا کانفیگ تکی سازگار نداره."),error:true});
        return;
      }
      if(parsed.kind==='profile'&&/^(?:ssh|wireguard|smartdns|tg):\/\//i.test(parsed.value)){
        setQuickInput(parsed.value);setQuickReturn('home');go('add');return;
      }
      if(parsed.kind==='subscription'&&(isAvaIssuedLink(parsed.value)||
        /^https?:\/\/[^/]+(?:\/[^/?#]+)*\/sub\/[^/?#]+(?:\?[^#]*)?$/.test(parsed.value))){avaScanned=parsed.value;}
      if(!avaScanned){
      setSource(parsed.kind === 'subscription' ? 'subscription' : 'single');
      setProfile(parsed.value);
      setSelectedNative(null);
      setSavedOpen(false);
      setActiveSaved(null);
      setProbeDelay(null); setProbeFeedback(null); setError('');
      // Keep old rows separate: this input has not been downloaded yet.
      if (parsed.kind === 'subscription') {
        setRows([]); setSelected(null); setRefetchUrl(''); setDelays({}); setBulkResultsCurrent(false);
      }
      setQrNotice({text: parsed.kind === 'subscription'
        ? tr("لینک ساب وارد شد؛ برای دانلود روی «دریافت کانفیگ‌ها» بزن.")
        : tr("کانفیگ وارد شد. می‌تونی ذخیره‌اش کنی یا خودت اتصال رو شروع کنی.")});
      }
    } catch (reason) {
      const code = (reason as {code?: string})?.code;
      setQrNotice({text: code === 'E_QR_CAMERA_PERMISSION' ? tr("برای اسکن به دوربین اجازه بده، یا تصویر QR رو انتخاب کن.")
        : code === 'E_QR_NO_CAMERA' ? tr("دوربین در دسترس نیست؛ می‌تونی QR رو از تصویر بخونی.")
        : fromImage ? tr("QR معتبر توی این تصویر پیدا نشد.") : tr("اسکن انجام نشد. دوباره امتحان کن."),error:true});
    } finally { lock.current = false; setQrBusy(false); }
    if(avaScanned)await importSubscription(avaScanned,undefined,true);
  };
  const showQr = (kind: XrayQrKind, value: string) => {
    const payload = xrayQrExport(kind,value);
    if (!payload) {setQrNotice({text:tr("این لینک یا کانفیگ برای خروجی QR معتبر نیست."),error:true}); return;}
    setQrNotice(null);
    Keyboard.dismiss();
    // Display stays local; exporting the image still requires a separate tap in the preview.
    setQrOutput({kind,value:payload});
  };
  const savedQr = async (item: StoredSource) => {
    if (lock.current || savedBusy || draft || probeBulk.running || !native.xray) return;
    lock.current = true;
    setQrBusy(true);
    try {
      const value = await native.xray.savedSource(item.id);
      if (!value) throw new Error();
      showQr(item.kind,value);
    } catch { setQrNotice({text:message(errors.E_SAVED_ACCESS),error:true}); }
    finally {lock.current = false; setQrBusy(false);}
  };
  const startBulk = async () => {
    if (lock.current || !rows.length || probeBulk.running) return;
    if (dnsLive || activeEngine || recentlySubmitted.current) { setProbeFeedback({entry: -1, text: message(errors.E_XRAY_PROBE_BUSY)}); return; }
    const opts = options();
    if (!opts) { setProbeFeedback({entry: -1, text: message(errors.E_XRAY_OPTIONS)}); return; }
    lock.current = true;
    setError(''); setProbeFeedback(null); setDelays({}); setBulkResultsCurrent(true); Keyboard.dismiss();
    const nativeProbe = (row:SubscriptionRow) => {
      const target=subscriptionNativeEngine(row), args=parseSubscriptionNativeArgs(row);
      if(!target||!args||!cap[target]||!native.xray?.probeNativeVpn||!native.xray.nativeProbeIdle)return undefined;
      if(target==='openvpn'&&!args[2]&&/^\s*auth-user-pass(?:\s|$)/im.test(args[0]))return undefined;
      return async (cancelled:()=>boolean):Promise<number|null> => {
        if(cancelled()||!await native.xray!.nativeProbeIdle!())return null;
        let attempted=false;
        try {
          if(target==='mmdssh'){
            const bridge=native.mmdssh!;
            const fingerprint=await bridge.discoverFingerprint(args[0],Number(args[1]));
            if(!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint))return null;
            const allow=await new Promise<boolean>(resolve=>Alert.alert(tx('بررسی هویت سرور SSH','Verify SSH server identity'),
              args[0]+':'+args[1]+'\n'+fingerprint+'\n'+tx('اثر انگشت را با مقدار معتبر ارائه‌دهنده مقایسه کن.','Compare this fingerprint to the provider’s trusted fingerprint.'),
              [{text:tr('انصراف'),style:'cancel',onPress:()=>resolve(false)},{text:tx('مطابقت دارد','Fingerprint matches'),onPress:()=>resolve(true)}],
              {cancelable:true,onDismiss:()=>resolve(false)}));
            if(!allow||cancelled()||!await native.xray!.nativeProbeIdle!())return null;
            attempted=true; await bridge.connect(args[0],Number(args[1]),args[2],args[3],fingerprint);
          }else{
            attempted=true;
            if(target==='wireguard')await native.wireguard!.connect(args[0]);
            else if(target==='anyconnect')await native.anyconnect!.connect(args[0],args[1],args[2]);
            else if(target==='ikev2')await native.ikev2!.connect(args[0],args[1],args[2],args[3]);
            else if(isExtraEngine(target))await extraNative[target]!.connect(...args);
            else return null;
          }
          if(cancelled())return null;
          return await native.xray!.probeNativeVpn!(opts);
        }finally{
          if(attempted){
            let idle=false;
            try {
              // A peer may already have torn the tunnel down. A rejected
              // disconnect does not by itself mean the old VPN still exists.
              let stopped:unknown;
              let stopTimer:ReturnType<typeof setTimeout>|undefined;
              try {stopped=await Promise.race([native[target]!.disconnect(),new Promise<false>(resolve=>{stopTimer=setTimeout(()=>resolve(false),25000)})]);} catch {}
              finally{if(stopTimer!==undefined)clearTimeout(stopTimer);}
              // No next test until both the VPN network and native state
              // are confirmed idle; a slow teardown gets sufficient time.
              const teardownDeadline=Date.now()+15000;
              while(Date.now()<teardownDeadline){
                try {
                  const phase=await native[target]!.status();
                  if((phase==='disconnected'||phase==='failed'||(phase==='unknown'&&stopped===true)) && await native.xray!.nativeProbeIdle!()){idle=true;break;}
                }catch{}
                await new Promise(resolve=>setTimeout(resolve,250));
              }
            }finally{
              if(!idle){
                probeBulk.cancel();
                setError(tx('VPN آزمایشی به‌طور کامل قطع نشد؛ ادامهٔ تست متوقف شد.','The temporary VPN did not fully disconnect; remaining tests stopped.'));
              }
            }
          }
        }
      };
    };
    try {
      const directProbeKinds=new Set(['VLESS','VMESS','TROJAN','SHADOWSOCKS','SS','SOCKS','SOCKS5','MASQUE']);
      const plan=rows.flatMap((row,index)=>row.kind==='INFO'?[]:[{index,profile:row.profile,
        isolated:!directProbeKinds.has(row.kind.toUpperCase()),nativeProbe:nativeProbe(row)}]);
      if(plan.some(row=>!!row.nativeProbe)){
        const confirm=await new Promise<boolean>(resolve=>Alert.alert(tx('تست همهٔ پروتکل‌ها','Test all protocols'),
          tx('برای تست هسته‌های مستقل، VPN موقتاً یکی‌یکی وصل و قطع می‌شود. در این مدت از VPN دیگری استفاده نکن.','Native VPN profiles briefly connect and disconnect one by one. Do not start another VPN during the test.'),
          [{text:tr('انصراف'),style:'cancel',onPress:()=>resolve(false)},{text:tr('تست همه'),onPress:()=>resolve(true)}],
          {cancelable:true,onDismiss:()=>resolve(false)}));
        if(!confirm)return;
      }
      await probeBulk.start(plan, opts);
    } finally { lock.current = false; }
  };
  const bulkResult = (i: number) => bulkResultsCurrent ? probeBulk.results[i] : undefined;
  const delayFor = (i: number) => {
    if (delays[i] !== undefined) return delays[i] ?? undefined;
    const result = bulkResult(i);
    return result?.status === 'success' ? result.latencyMs : undefined;
  };
  const testProfile = async (entry?: number) => {
    if (lock.current || !native.xray) return;
    const liveProfileProbe = entry !== undefined && activeEngine === 'xray' && states.xray === 'connected' && connectedEntry === entry;
    if (dnsLive || (activeEngine || recentlySubmitted.current) && !liveProfileProbe) { setProbeFeedback({entry, text: message(errors.E_XRAY_PROBE_BUSY)}); return; }
    const input = entry === undefined ? profile.trim() : rows[entry]?.profile;
    const opts = options();
    if (!input) { setProbeFeedback({entry, text: message(errors.E_XRAY_PROFILE)}); return; }
    if (!opts) { setProbeFeedback({entry, text: message(errors.E_XRAY_OPTIONS)}); return; }
    lock.current = true;
    setTestingEntry(entry ?? null); setTesting(true); setError(''); setProbeFeedback(null); setProbeDelay(null); Keyboard.dismiss();
    try {
      const ms = await (liveProfileProbe ? native.xray.probeConnected(opts) : native.xray.probe(input, opts));
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) throw new Error('test failed');
      if (entry === undefined) setProbeDelay(ms);
      else setDelays(current => ({...current, [entry]: ms}));
    } catch (reason) {
      const code = (reason as {code?: string})?.code || '';
      if (entry !== undefined) setDelays(current => ({...current, [entry]: null}));
      setProbeFeedback({entry, text: lookupError(code) || message(errors.E_XRAY_PROBE)});
    } finally { lock.current = false; setTesting(false); setTestingEntry(null); }
  };
  const noteExitSession=(engine:RuntimeEngine,opts?:string|null,flag:string|null=null)=>{
    let safe=engine!=='xray';
    if(engine==='xray'&&opts)try{
      // Custom direct rules can bypass even a VPN-bound request in the engine.
      const raw=JSON.parse(opts)?.route_direct;
      safe=typeof raw==='string'&&!raw.trim();
    }catch{}
    setExitSession({engine,id:++exitSequence.current,safe,flag});
  };
  const connect = async (wireGuardConfig?: string, extensionArgs?: string[], entry?: number, openVpnStored=false, wireGuardId?:string) => {
    const rowTap = entry !== undefined && engine === 'xray' && source === 'subscription';
    const switchXray = rowTap && activeEngine === 'xray' && states.xray === 'connected';
    if (lock.current || dnsLive || savedBusy || probeBulk.running || (activeEngine || recentlySubmitted.current) && !switchXray || !cap[engine]) return;
    if(!appTrafficReady){setError(tr("تنظیمات هنوز در حال بارگذاری‌اند. یک لحظه صبر کن.","Settings are still loading. Please wait a moment."));return;}
    if (switchXray && connectedEntry === entry) return;
    if (engine === 'wireguard' && (!wireGuardConfig?.trim() || wireGuardConfig.length > 262144)) { setError(tr("کانفیگ WireGuard معتبر نیست.")); return; }
    const xrayInput = source === 'subscription' ? (rowTap ? rows[entry!]?.profile : selectedProfile) : profile.trim();
    const opts = engine === 'xray' ? options() : null;
    if (engine === 'xray' && !opts) { setError(message(errors.E_XRAY_OPTIONS)); return; }
    if (engine === 'xray' && !xrayInput) { setError(source === 'single' ? message(errors.E_XRAY_PROFILE) : tr("یک کانفیگ قابل اتصال از فهرست انتخاب کنید.")); return; }
    if (engine === 'ikev2' && (!server.trim() || !username.trim() || !secret || !/^[a-zA-Z0-9.:-]+$/.test(server.trim()))) { setError(tr("نام میزبان، نام کاربری و گذرواژه را وارد کنید.")); return; }
    if (engine === 'anyconnect' && (!ocServer.trim() || !ocUsername.trim() || (!ocSecret && !canUseSavedOc))) { setError(message(errors.E_OC_INPUT)); return; }
    if (isExtraEngine(engine) && !extensionArgs?.length && !(engine==='openvpn' && openVpnStored && savedOvpn?.canConnect)) { setError(tr("اطلاعات لازم برای اتصال رو وارد کن.")); return; }
    lock.current = true;
    setPending(true); setError(''); Keyboard.dismiss();
    setSelectedBeforeAttempt(null);
    let ocSavedForQuick=false;
    let comparisonLease:string|null=null;
    try {
      await flushAppTraffic();
      if(engine!=='xray')comparisonLease=await armComparison(engine,'');
      if (engine === 'wireguard') await native.wireguard!.connect(wireGuardConfig!);
      else if (engine === 'xray') {
        if (switchXray) {
          if (!await native.xray!.disconnect()) {
            setError(tx('قطع اتصال قبلی تأیید نشد.','Could not stop the previous connection.'));
            return;
          }
          recentlySubmitted.current = null;
          setConnectedEntry(null);
        }
        comparisonLease=await armComparison('xray',source==='subscription'?refetchUrl:'');
        try {
          await native.localProxy?.stop();
          await native.xray!.connect(xrayInput!, opts!);
        } catch (reason) {
          if (switchXray) setStates(await fetchStatuses());
          throw reason;
        }
        if (source === 'subscription') {
          const index = rowTap ? entry! : selected;
          setConnectedEntry(index);
          if (rowTap) {
            setSelected(index);
            if (activeSaved && refetchUrl) void keepSelection(activeSaved,refetchUrl,rows,index);
          }
        } else setConnectedEntry(null);
      }
      else if (engine === 'anyconnect') {
        const oc = native.anyconnect!;
        setOcNotice('');
        if (!ocSecret) { await oc.connectRemembered(ocServer.trim(), ocUsername.trim()); ocSavedForQuick=true; }
        else {
          await oc.connect(ocServer.trim(), ocUsername.trim(), ocSecret);
          try {
            if (!await oc.saveRemembered(ocServer.trim(), ocUsername.trim(), ocSecret)) throw new Error();
            const saved = await oc.remembered();
            if (!saved) throw new Error();
            setOcRemembered(saved);
            setOcServer(saved.server);
            setOcUsername(saved.username);
            ocSavedForQuick=true;
          } catch {
            // Connection is already up: don't misreport a Keystore error as a tunnel failure.
            setOcNotice(tr("وصل شد، ولی این بار اطلاعات ورود ذخیره نشد."));
          }
        }
      }
      else if (engine === 'openvpn' && openVpnStored) {
        const openvpn=extraNative.openvpn;
        if(!openvpn?.connectStoredProfile) throw {code:'E_OVPN_SAVED_PROFILE'};
        await openvpn.connectStoredProfile();
      }
      else if (engine === 'openvpn' && extensionArgs?.[3] === 'use-openvpn-saved') {
        const openvpn = extraNative.openvpn;
        if (!openvpn?.connectSaved) throw {code:'E_OVPN_CREDENTIALS'};
        await openvpn.connectSaved(extensionArgs[0], extensionArgs[1]);
      }
      else if (isExtraEngine(engine)) await extraNative[engine]!.connect(...extensionArgs!);
      else await native.ikev2!.connect(server.trim(), identity.trim() || username.trim(), username.trim(), secret);
      try {
        let token='';
        if (engine==='xray' && xrayInput) token=await quickFingerprint(xrayInput);
        else if(engine==='wireguard' && wireGuardId && wireGuardConfig) token=wireGuardId+':'+await quickFingerprint(wireGuardConfig);
        else if (engine==='anyconnect' && ocSavedForQuick) token=await quickFingerprint(ocServer.trim()+'\u0000'+ocUsername.trim());
        else if(engine==='openvpn') {
          const metadata=await extraNative.openvpn?.savedProfileSummary?.();
          if (metadata?.canConnect && metadata.fingerprint) {
            if (openVpnStored) token=metadata.fingerprint;
            else if (extensionArgs?.[0]) {
              const config=extensionArgs[0].replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
              if(await quickFingerprint(config+'\u0000'+extensionArgs[1])===metadata.fingerprint) token=metadata.fingerprint;
            }
          }
        }
        quickVpn?.recordQuickVpn?.(engine,token,opts);
      } catch {}
      const configFlag=engine==='xray'?flagCountry(
        source==='subscription'&&((entry??selected)!==null)?rows[(entry??selected)!]?.name:saved.find(item=>item.id===activeSaved)?.label,
        profileFragment(xrayInput),
      ):null;
      noteExitSession(engine,opts,configFlag);
      recentlySubmitted.current = {target:engine,at:Date.now()};
      setDebugAccount(engine==='xray'&&source==='subscription'&&refetchUrl?{engine,url:refetchUrl}:null);
      setMmdConnected(null);
      setStates(await fetchStatuses());
      if (!rowTap) go('home');
    } catch (reason) {
      await cancelComparison(comparisonLease);
      viewport.current?.scrollTo({y:0,animated:true});
      const code = (reason as {code?: string})?.code || '';
      if(Object.prototype.hasOwnProperty.call(errors,code))setDebugNativeError({code,at:Date.now()});
      if (!/CANCEL(?:L)?ED$/.test(code)) setError(lookupError(code) || tr("شروع VPN ناموفق بود. تنظیمات، گواهی و دسترسی سرور را بررسی کنید."));
    } finally {
      if (!activeSaved || source !== 'single') setProfile(''); setSecret(''); setOcSecret('');
      lock.current = false; setPending(false);
    }
  };

  const mmdEngine=subscriptionNativeEngine;
  const mmdRowsFor = (id:Engine) => rows.filter(row=>mmdEngine(row)===(id==='ssh'?'mmdssh':id));
  const connectMmd = async (row:SubscriptionRow) => {
    const target=mmdEngine(row);
    if(!target||!row.nativeConfig||!cap[target]||lock.current||inFlight||liveConnection)return;
    if(!appTrafficReady){setError(tr("تنظیمات هنوز در حال بارگذاری‌اند. یک لحظه صبر کن.","Settings are still loading. Please wait a moment."));return;}
    const args=parseSubscriptionNativeArgs(row);
    if(!args)return;
    if(target==='openvpn'&&!args[2]&&/^\s*auth-user-pass(?:\s|$)/im.test(args[0])){
      setMmdOpenVpnDraft({config:args[0],username:args[1],tryId:++draftSequence.current});
      setSetupOrigin(screen==='library'?'library':setupOrigin);setEngine('openvpn');go('setup');return;
    }
    lock.current=true;
    setSelectedBeforeAttempt(null);
    setPending(true);setError('');Keyboard.dismiss();
    let comparisonLease:string|null=null;
    const arm=async()=>{comparisonLease=await armComparison(target,source==='subscription'?refetchUrl:'');};
    try{
      await flushAppTraffic();
      if(target==='mmdssh'){
        const bridge=native.mmdssh!;
        const port=Number(args[1]);
        if(!Number.isInteger(port)||port<1||port>65535)return;
        const fingerprint=await bridge.discoverFingerprint(args[0],port);
        if(!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint))throw Error();
        const proceed=await new Promise<boolean>(resolve=>Alert.alert(
          tx('بررسی هویت سرور SSH','Verify SSH server identity'),
          args[0]+':'+port+'\n'+fingerprint+'\n\n'+tx(
            'قبل از ارسال گذرواژه، این اثرانگشت را با مقداری که مدیر سرویس از یک مسیر مطمئن داده مقایسه کن.',
            'Before sending your password, compare this fingerprint with the one from your provider over a trusted channel.'),
          [{text:tr('انصراف'),style:'cancel',onPress:()=>resolve(false)},
           {text:tx('مطابقت داشت؛ اتصال','Fingerprint matches; connect'),onPress:()=>resolve(true)}],
          {cancelable:true,onDismiss:()=>resolve(false)}));
        if(!proceed)return;
        const live=await fetchStatuses();
        if(runtimeEngineIds.some(id=>['connected','connecting','reconnecting'].includes(live[id])))return;
        await arm();
        if(!await bridge.connect(args[0],port,args[2],args[3],fingerprint))throw Error();
      }
      else {
        await arm();
        if(target==='wireguard')await native.wireguard!.connect(args[0]);
        else if(target==='anyconnect')await native.anyconnect!.connect(args[0],args[1],args[2]);
        else if(target==='ikev2')await native.ikev2!.connect(args[0],args[1],args[2],args[3]);
        else if(isExtraEngine(target))await extraNative[target]!.connect(...args);
      }
      noteExitSession(target,null,flagCountry(row.name));
      recentlySubmitted.current={target,at:Date.now()};
      setDebugAccount(source==='subscription'&&refetchUrl?{engine:target,url:refetchUrl}:null);
      setMmdConnected({target,name:row.name,row});
      setStates(await fetchStatuses());
      go('home');
    }catch(reason){
      await cancelComparison(comparisonLease);
      const code=(reason as {code?:string})?.code||'';
      if(Object.prototype.hasOwnProperty.call(errors,code))setDebugNativeError({code,at:Date.now()});
      if(target==='openvpn'&&['E_OVPN_AUTH','E_OVPN_CREDENTIALS'].includes(code)){
        // Keep the exact TCP/UDP profile chosen by the user. Do not retry
        // rejected credentials or silently use credentials from another profile.
        setMmdOpenVpnDraft({config:args[0],username:args[1],tryId:++draftSequence.current});
        setSetupOrigin(screen==='library'?'library':setupOrigin);setEngine('openvpn');go('setup');
      }else viewport.current?.scrollTo({y:0,animated:true});
      if(!/CANCEL(?:L)?ED$/.test(code))setError(lookupError(code)||tr("شروع VPN ناموفق بود. تنظیمات، گواهی و دسترسی سرور را بررسی کنید."));
    }finally{lock.current=false;setPending(false);}
  };
  const disconnect = async () => {
    const target=activeEngine || recentlySubmitted.current?.target || engine;
    if (lock.current || !native[target]) return;
    lock.current = true;
    setPending(true); setError('');
    try {
      if (!await native[target]!.disconnect()) throw new Error('Not disconnected');
      recentlySubmitted.current = null;
      setMmdConnected(null);
      setConnectedEntry(null);
      setExitSession(null);
      setDebugAccount(null);
      setStates(await fetchStatuses());
    } catch { setError(tr("قطع VPN تأیید نشد. وضعیت VPN را در تنظیمات اندروید بررسی کنید.")); }
    finally { lock.current = false; setPending(false); }
  };

  const forgetAnyConnect = () => {
    if (!native.anyconnect || lock.current || activeEngine === 'anyconnect') return;
    Alert.alert(tr("پاک کردن اطلاعات ورود؟"), tr("نام کاربری و رمز ذخیره‌شدهٔ AnyConnect از همین دستگاه پاک می‌شن."), [
      {text:tr("انصراف"),style:'cancel'},
      {text:tr("پاک کردن"),style:'destructive',onPress: async () => {
        if (lock.current) return;
        lock.current = true;
        setPending(true);
        try {
          if (!await native.anyconnect!.forgetRemembered()) throw new Error();
          setOcRemembered(null); setOcServer(''); setOcUsername(''); setOcSecret('');
          setOcNotice(tr("اطلاعات ذخیره‌شده پاک شد."));
        } catch { setOcNotice(message(errors.E_OC_SAVED_ACCESS)); }
        finally { lock.current = false; setPending(false); }
      }},
    ]);
  };

  const inFlight = checking || pending || loadingSub || testing || probeBulk.running || savedBusy || qrBusy;
  const liveConnection = dnsLive || !!activeEngine || !!recentlySubmitted.current;
  const quickKind=classifyQuickImport(quickInput);
  const wrapperReason=(row:SubscriptionRow)=>dnsCarrierKinds.has(row.kind.toLowerCase())&&!row.profile
    ?tx('هستهٔ DNS یا تنظیمات امنیتی سازگار در دسترس نیست.','DNS engine or compatible secure settings unavailable.')
    :['STUNNEL+TLS','WSTUNNEL','NAIVE'].includes(row.kind)&&!!row.profile
    ?tx('فقط TCP؛ DNS از طریق اتصال TCP؛ UDP مسدود است.','TCP only; DNS through TCP; other UDP blocked.')
    :wrapperSubscriptionKind(row.kind)
      ?['WS','WSS','WSTUNNEL'].includes(row.kind.toUpperCase())
        ?tx('نیاز به WSTunnel TLS و پل SOCKS5 معتبر؛ مقصد داخلی سرور است.','Requires WSTunnel TLS with a valid server-side SOCKS5 bridge.')
        :tx('نیاز به پروفایل TLS/SOCKS5 معتبر با پروتکل داخلی مشخص.','Requires verified TLS/SOCKS5 with explicit inner protocol.')
      :undefined;
  const profileSubtitle=(row:SubscriptionRow)=>{
    const label=subscriptionConfigLabel(row)||tx('کانفیگ بدون نام','Unnamed configuration');
    if(row.profile?.startsWith('dnst://')&&['MasterDNS','StormDNS','CottenDNS'].includes(row.kind)){
      try{const b=row.profile.slice(7).replace(/-/g,'+').replace(/_/g,'/');const p=JSON.parse(globalThis.atob(b+'='.repeat((4-b.length%4)%4)));
        if(p?.transport?.encryption===1)return label+' · '+tx('XOR ضعیف','XOR (weak)');
      }catch{}
    }
    return label;
  };
  const quickProfile=quickKind?.kind==='profile'?singleProfileLabelRow(quickKind.value):undefined;
  const subscriptions=saved.filter(item=>item.kind==='subscription');
  const [panelNames,setPanelNames]=useState<Record<string,string>>({});
  const [subscriptionNameRefresh,setSubscriptionNameRefresh]=useState(0);
  useEffect(()=>{
    if(screen!=='subscriptions'||!visible||!native.xray)return;
    const bridge=native.xray;
    const managed=saved.filter(s=>s.kind==='subscription').slice(0,visibleSubscriptions)
      .filter(s=>s.provider==='ava'||s.provider==='ava_mmd');
    if(!managed.length)return;
    let live=true;
    let index=0;
    async function readNames(){
      while(live&&index<managed.length){
        const {id}=managed[index++];
        try{
          const source=await bridge.savedSource(id);
          if(!source||!live)continue;
          const name=await queryAvaSubscriptionUsername(source);
          if(live&&name)setPanelNames(old=>old[id]===name?old:{...old,[id]:name});
        }catch{/* An unreachable or older Core leaves the locally saved label intact. */}
      }
    }
    void readNames();
    void readNames();
    return()=>{live=false;};
  },[screen,visible,saved,visibleSubscriptions,subscriptionNameRefresh]);

  const providerLabel=(provider?:SubscriptionProvider)=>provider==='ava_mmd'?tx('آوامش (MMD)','AvaMesh (MMD)'):
    provider==='ava'?tx('آوامش','AvaMesh'):tx('اشتراک معمولی','Regular subscription');
  // Keep the stored name intact; modernize only the known automatic labels from earlier builds.
  const subscriptionName=(label:string)=>{
    const legacy=/^(?:ساب|اشتراک|اشتراک معمولی|سرویس آوامش|Ava · MMD|AvaMesh service|Regular subscription|Subscription|Sub) ([0-9۰-۹٠-٩]+)$/i.exec(label);
    return legacy?tx('اشتراک','Subscription')+' '+Number(legacy[1].replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)%16))).toLocaleString(locale):label;
  };
  const nextSubscriptionLabel=()=>{
    const names=new Set(subscriptions.map(item=>subscriptionName(item.label)));
    let n=1;
    const label=()=>tx('اشتراک','Subscription')+' '+n.toLocaleString(locale);
    while(names.has(label())) n++;
    return label();
  };
  const openAdd=(from:'home'|'subscriptions'='home')=>{
    setDraft(null);setQuickInput('');setQrNotice(null);setError('');setQuickReturn(from);go('add');
  };
  const openSubscriptions=()=>{
    setDraft(null);setStoredAccount(null);setQuickInput('');setQrNotice(null);setError('');setVisibleSubscriptions(40);go('subscriptions');void loadSaved(false);
  };
  const showStoredAccount=async(item:StoredSource)=>{
    if(!native.xray||inFlight||lock.current)return;
    lock.current=true;
    setSavedBusy(true);setError('');
    try{
      const url=await native.xray.savedSource(item.id);
      if(!url||!isAvaIssuedLink(url))throw new Error();
      if(visibleRef.current){
        setStoredAccount({id:item.id,url,label:panelNames[item.id]||subscriptionName(item.label)});
        requestAnimationFrame(()=>viewport.current?.scrollTo({y:0,animated:false}));
      }
    }catch{setError(message(errors.E_SAVED_ACCESS));}
    finally{lock.current=false;setSavedBusy(false);}
  };
  const submitQuick=async(saveOnly=false)=>{
    if(!quickKind||!native.xray||inFlight||lock.current)return;
    const candidate=quickKind;
    if(candidate.kind==='subscription'&&!liveConnection&&!saveOnly){
      const result=await importSubscription(candidate.value);
      if(result.ok){setQuickInput('');setQrNotice(null);}
      return;
    }
    lock.current=true;
    setSavedBusy(true);setError('');Keyboard.dismiss();
    try{
      let label=candidate.kind==='profile'?(quickProfile&&subscriptionConfigLabel(quickProfile))||tx('کانفیگ تکی','Single profile'):
        nextSubscriptionLabel();
      if(candidate.kind==='profile'&&quickProfile&&(dnsCarrierKinds.has(quickProfile.kind.toLowerCase())||quickProfile.kind==='DNS Tunnel')){
        try{const parsed=JSON.parse(await native.xray.editableProfile(candidate.value));
          if(typeof parsed?.tag==='string'&&parsed.tag.trim())label=parsed.tag.trim().slice(0,100);
        }catch{}
      }
      const item=await native.xray.saveSource(null,candidate.kind,label,candidate.value);
      setSaved(await native.xray.listSaved());
      setQuickInput('');setQrNotice(null);
      if(candidate.kind==='profile'&&!liveConnection&&!saveOnly){
        const nativeRow=await native.xray.parseStandaloneNative?.(candidate.value);
        setSource('single');setActiveSaved(item.id);setRefetchUrl('');setSelected(null);setUsage(null);setMmdConnected(null);
        if(nativeRow){
          setRows([nativeRow]);setSelectedNative(smartDnsEndpoint(nativeRow)||telegramProxyLink(nativeRow)?null:0);setProfile('');
          const target=subscriptionNativeEngine(nativeRow);
          if(target)setEngine(selectableUiEngine(target));
        }else{setRows([]);setSelectedNative(null);setProfile(candidate.value);setEngine('xray');}
        await keepSelection(item.id,candidate.value);const dnsEndpoint=nativeRow&&smartDnsEndpoint(nativeRow);if(dnsEndpoint){setDnsDraft(dnsEndpoint);setDnsOrigin('add');go('dns');}else if(nativeRow&&telegramProxyLink(nativeRow))go('library');else go('home');
      }else if(candidate.kind==='profile'){
        setQrNotice({text:tx('کانفیگ ذخیره شد؛ اتصال فعلی تغییر نکرد.','Profile saved. Your active connection was not changed.')});
      }else{
        setVisibleSubscriptions(40);go('subscriptions');
      }
    }catch(reason){setError(lookupError((reason as {code?:string})?.code||'')||message(errors.E_SAVED_ACCESS));}
    finally{lock.current=false;setSavedBusy(false);}
  };
  const stagedNative=(source==='subscription'||!profile.trim())&&selectedNative!==null&&rows[selectedNative]?
    selectSubscriptionDefault([rows[selectedNative]],cap):null;
  const nativeChoice=stagedNative&&stagedNative.engine!=='xray'&&engine===selectableUiEngine(stagedNative.engine)?stagedNative:null;
  const currentEngine = activeEngine || recentlySubmitted.current?.target || mmdConnected?.target || nativeChoice?.engine || engine;
  const currentPhase = phaseAfterSelection(currentEngine, states[currentEngine], selectedBeforeAttempt);
  const savedSubscription = source === 'subscription' && !!activeSaved && !!refetchUrl;
  const ready = !!nativeChoice || !!cap[engine] && (engine === 'xray' ? !!(source === 'subscription' ? selectedProfile : profile.trim())
    : engine === 'anyconnect' ? canUseSavedOc : engine === 'openvpn' && !!savedOvpn?.canConnect);
  const activeLabel = dnsLive ? 'Just DNS' : currentEngine==='mmdssh'?'SSH Proxy':engines.find(([id]) => id === currentEngine)?.[1];
  const isConnected = dns.phase === 'connected' || !!activeEngine && currentPhase === 'connected';
  useEffect(()=>{
    if(debugAccount&&states[debugAccount.engine]!=='connected'&&states[debugAccount.engine]!=='connecting'&&states[debugAccount.engine]!=='reconnecting'&&!pending&&!recentlySubmitted.current)setDebugAccount(null);
  },[debugAccount,states,pending]);
  const debug=useAvaDebug(dnsLive?'dns':activeEngine??currentEngine,dnsLive?dns.phase:currentPhase,
    debugAccount?.engine===activeEngine?debugAccount?.url??'':'',error,debugNativeError);
  const mapVisible=mapBackground&&visible&&screen==='home';
  const mapConnected=mapVisible&&isConnected&&!dnsLive&&!!activeEngine;
  const eligibleExitSession=exitLocation&&mapConnected&&exitSession&&
    exitSession.engine===activeEngine&&exitSession.safe?exitSession.id:null;
  const verifiedSession = gpsSession(isConnected && !pending, dnsLive, activeEngine, exitSession);
  const gps = useExitGps(verifiedSession, visible && settingsOpen && settingsSection === 'connection', language === 'fa');
  const zoneSync = useExitTimeZone(verifiedSession, visible && settingsOpen && settingsSection === 'connection');
  const verifiedCountry=useExitCountry(eligibleExitSession);
  const xrayFlag=()=>{
    if(source==='subscription'){
      const i=connectedEntry??selected;
      return i===null?null:flagCountry(rows[i]?.name,profileFragment(rows[i]?.profile));
    }
    return flagCountry(saved.find(item=>item.id===activeSaved)?.label,profileFragment(profile));
  };
  const declaredCountry=mapConnected?mappableCountry(exitSession?.engine===activeEngine?exitSession?.flag??null:
    activeEngine==='xray'?xrayFlag():mmdConnected?.target===activeEngine?flagCountry(mmdConnected?.name):null):null;
  const country=mappableCountry(verifiedCountry)||(!verifiedCountry?declaredCountry:null);
  const flagBased=!!declaredCountry&&!verifiedCountry;

  const history = useHomeRates(visible && screen === 'home' && isConnected && !pending,
    activeEngine === 'mmdssh' ? readMmdSshRates : activeEngine === 'xray' ? readXrayRates :
    activeEngine === 'anyconnect' ? readAnyConnectRates : activeEngine === 'openvpn' ? readOpenVpnRates :
    activeEngine === 'sstp' ? readSstpRates : activeEngine === 'l2tp' ? readL2tpRates : activeEngine === 'amneziawg' ? readAmneziaRates : undefined);
  const dashboardProfile = dnsLive ? undefined : mmdConnected?.target===currentEngine ? mmdConnected.row :
    nativeChoice?.row ?? (currentEngine==='xray'&&source==='subscription' ? rows[connectedEntry??selected??-1] : undefined);
  const singleProfile = currentEngine==='xray'&&source==='single'&&profile.trim()
    ? singleProfileLabelRow(profile.trim()) : undefined;
  const dashboardProtocol = dashboardProfile ? subscriptionProtocolLabel(dashboardProfile.kind)
    : singleProfile && !dnsLive ? subscriptionProtocolLabel(singleProfile.kind) : activeLabel;
  const configName = dashboardProfile ? (source==="single"&&saved.find(item=>item.id===activeSaved)?.label)||profileSubtitle(dashboardProfile) :
    (engine === 'xray' && source === 'subscription' ? (savedSubscription ? saved.find(item=>item.id===activeSaved)?.label || tr("ساب ذخیره‌شده") : null)
    : engine === 'xray' && profile.trim() ? saved.find(item=>item.id===activeSaved)?.label || (singleProfile&&subscriptionConfigLabel(singleProfile)) || tr("کانفیگ تکی Xray")
    : engine === 'anyconnect' && canUseSavedOc ? tr("اتصال ذخیره‌شدهٔ AnyConnect")
    : engine === 'openvpn' && savedOvpn ? componentText(language,"پروفایل ذخیره‌شدهٔ OpenVPN") : null);
  const changeEngine = (id: Engine, destination: 'home' | 'setup' = 'setup', origin: SetupOrigin = 'add') => {
    if (inFlight || liveConnection || (!cap[id] && !(id==='ssh'&&cap.mmdssh))) return;
    if (id !== engine) {
      // Keep staged Xray data when visiting another protocol; no credentials are added to storage.
      setEngine(id); setServer(''); setUsername(''); setIdentity(''); setSecret(''); setOcSecret('');
    }
    setError('');
    setMmdConnected(null);
    setSelectedNative(null);
    setMmdOpenVpnDraft(null);
    if (destination === 'setup') setSetupOrigin(origin);
    go(destination);
  };
  const openLibrary = () => {
    if (inFlight || liveConnection && (activeEngine !== 'xray' || states.xray !== 'connected' || !rows.length)) return;
    if (engine === 'wireguard' || !cap.xray) { if (cap.wireguard) changeEngine('wireguard','setup','home'); else go('add'); return; }
    setPickingProfile(false);setEngine('xray'); go('library'); void loadSaved();
  };
  const openProfilePicker=()=>{
    if(inFlight||liveConnection||(!cap.xray&&!rows.length))return;
    setError('');setSavedOpen(!rows.length&&!savedSubscription);setPickingProfile(true);go('library');
    if(!rows.length&&!savedSubscription)void loadSaved(false);
  };
  const chooseSubscriptionProfile=(i:number)=>{
    if(!pickingProfile||inFlight||liveConnection||!rows[i])return;
    const candidate=selectSubscriptionDefault([rows[i]],cap);
    if(!candidate)return;
    const xray=candidate.engine==='xray';
    // The failed native attempt is not the selected profile. Retire its
    // display and retry state together before returning to the dashboard.
    setMmdConnected(null);
    setConnectedEntry(null);
    setMmdOpenVpnDraft(null);
    setExitSession(null);
    setSelectedBeforeAttempt(candidate.engine);
    setSelected(xray?i:null);setSelectedNative(xray?null:i);
    setEngine(selectableUiEngine(candidate.engine));
    setProbeFeedback(null);setError('');go('home');
    void keepSelection(activeSaved,refetchUrl,rows,i);
  };

  const retryMmd=!!mmdConnected&&currentPhase==='failed'&&!liveConnection;
  const powerLabel = liveConnection ? tr("قطع VPN")
    : retryMmd ? tx("تلاش دوباره","Try again")
    : ready ? tr("اتصال") : savedSubscription&&rows.length ? tx('کانفیگ سازگار پیدا نشد','No compatible profile')
    : savedSubscription ? (loadingSub ? tr("در حال دریافت…") : tr("دریافت کانفیگ‌های ساب"))
    : cap[engine] ? `${tr("تنظیم ")}${activeLabel}` : tr("انتخاب نوع اتصال");
  const powerAction = () => {
    if (dnsLive) {
      if(dns.phase==='connected') void toggleDns('').catch(()=>setError(dnsText(language,'failed')));
      return;
    }
    if (liveConnection) void disconnect();
    else if (retryMmd&&mmdConnected) void connectMmd(mmdConnected.row);
    else if (nativeChoice) void connectMmd(nativeChoice.row);
    else if (ready) void connect(undefined,undefined,undefined,engine==='openvpn');
    else if (savedSubscription&&rows.length)openProfilePicker();
    else if (savedSubscription) void importSubscription(refetchUrl,activeSaved!);
    else if (cap[engine]) changeEngine(engine,'setup','home');
    else go('protocols');
  };
  useEffect(()=>{
    if (!visible||checking||pending) return;
    if (dns.phase==='connected') quickVpn?.publishQuickVpn?.('dns');
    else if (activeEngine && states[activeEngine]==='connected') quickVpn?.publishQuickVpn?.(activeEngine);
    else quickVpn?.publishQuickVpn?.(null);
  },[visible,checking,pending,dns.phase,activeEngine,states]);
  const [ikeDiagnostic,setIkeDiagnostic]=useState<string|null>(null);
  useEffect(()=>{
    let current=true;
    setIkeDiagnostic(null);
    if(visible&&currentEngine==='ikev2'&&currentPhase==='failed'){
      void native.ikev2?.diagnostic?.().then(code=>{if(current){setIkeDiagnostic(code);if(code&&['authentication','proposal','network'].includes(code))setDebugNativeError({code:'IKEv2 '+code,at:Date.now()});}}).catch(()=>{});
    }
    return ()=>{current=false;};
  },[visible,currentEngine,currentPhase]);
  const ikeExplanation=ikeDiagnostic==='authentication'
    ?tx('سرور هویت یا اطلاعات ورود IKEv2 را تأیید نکرد.','IKEv2 could not verify the server identity or sign-in credentials.')
    :ikeDiagnostic==='proposal'
    ?tx('تنظیمات رمزنگاری سرور با IKEv2 اندروید سازگار نبود.','The server and Android could not agree on IKEv2 encryption.')
    :ikeDiagnostic==='network'
    ?tx('اندروید نتوانست به سرور IKEv2 دسترسی پیدا کند.','Android could not reach the IKEv2 server.')
    :tx('اندروید اتصال IKEv2 را برقرار نکرد. آدرس سرور، گواهی و تنظیمات ورود را بررسی کن.',
        'Android could not establish IKEv2. Check the server address, certificate, and sign-in configuration.');
  const showImportedRows=source==='subscription'||(!profile.trim()&&rows.length===1&&!!rows[0].nativeConfig);
  const libraryEntries=screen==='library'&&showImportedRows
    ? subscriptionRowsForDisplay(rows,cap,pickingProfile) : [];
  const libraryCounts=screen==='library'&&showImportedRows
    ? libraryEntries.reduce((stats,{row})=>({total:stats.total+Number(row.kind!=='INFO'),available:stats.available+Number(selectSubscriptionDefault([row],cap)!==null)}),{total:0,available:0})
    : {total:0,available:0};
  const librarySelectedIndex=selectedNative??selected;
  const librarySelection=librarySelectedIndex!==null&&rows[librarySelectedIndex]?`${subscriptionProtocolLabel(rows[librarySelectedIndex].kind)} · ${profileSubtitle(rows[librarySelectedIndex])}`:null;
  const sortedLibraryRows=pickingProfile||screen==='library'
    ? [...libraryEntries].sort((a,b)=>sort==='name'?a.row.name.localeCompare(b.row.name):
      sort==='delay'?(delayFor(a.i)??Infinity)-(delayFor(b.i)??Infinity)||a.i-b.i:a.i-b.i).slice(0,visibleRows)
    : [];
  const profileTiles:ProfileDesignItem[]=pickingProfile&&screen==='library'?sortedLibraryRows.map(({row,i})=>{
    const native=mmdEngine(row);
    const tech=subscriptionProtocolLabel(row.kind);
    const selectable=selectSubscriptionDefault([row],cap)!==null;
    const bulk=bulkResult(i);
    const entryDelay=delayFor(i);
    const ping=testingEntry===i||bulk?.status==='pending' ? tx('در حال تست…','Testing…')
      : entryDelay!==undefined ? `${entryDelay.toLocaleString(locale)} ms`
      : delays[i]===null||bulk?.status==='failure' ? tx('بی‌پاسخ','No response')
      : (bulk?.status==='cancelled'||bulk?.status==='unsupported') ? tx('تست نشد','Not tested')
      : undefined;
    const pingTone:LatencyTone|undefined=testingEntry===i||bulk?.status==='pending'||bulk?.status==='cancelled' ? 'muted'
      : entryDelay!==undefined ? latencyToneForMs(entryDelay)
      : delays[i]===null||bulk?.status==='failure' ? 'bad'
      : undefined;
    const subtitle=profileSubtitle(row);
    return {
      index:i,
      id:native==='mmdssh'?'ssh':native??(row.profile?'xray':'profile'),
      title:tech,
      extra:subscriptionEndpointLabel(row),
      subtitle,
      hint:wrapperReason(row)??(selectable?undefined:native
        ? !parseSubscriptionNativeArgs(row)
          ? tx('اطلاعات اتصال این پروفایل کامل نیست.','This profile is missing required connection settings.')
          : !cap[native]
            ? tx('موتور اتصال روی این دستگاه در دسترس نیست.','The connection engine is unavailable on this device.')
            : undefined
        : row.profile && !cap.xray
          ? tx('موتور اتصال روی این دستگاه در دسترس نیست.','The connection engine is unavailable on this device.')
          : row.kind==='SmartDNS'
            ? tx('فقط DNS؛ از Just DNS استفاده کن.','DNS only; use Just DNS.')
          : row.kind==='MTProto'
            ? tx('فقط پروکسی تلگرام.','Telegram proxy only.')
          : row.kind==='PPTP'
            ? tx('در اندروید پشتیبانی نمی‌شود.','Not supported on Android.')
          : row.kind==='NAIVE'
            ? tx('نیازمند هستهٔ Cronet و نام کاربری بدون : است.','Requires a Cronet-enabled build and a username without a colon.')
          : extendedSubscriptionKind(row.kind)
            ? ['SOFTETHER','NAIVE'].includes(row.kind)
              ? tx('هسته یا تنظیمات لازم هنوز در دسترس نیست.','Required engine or settings unavailable.')
              : tx('اطلاعات اتصال ناقص یا ناسازگار است.','Incomplete or incompatible connection settings.')
            : tx('این مورد پروفایل قابل اتصال نیست.','This item is not a connectable profile.')),
      ping,
      pingTone,
      selected: selected===i||selectedNative===i,
      disabled: inFlight||liveConnection,
      available: selectable,
      accessibilityName:tx('انتخاب کانفیگ','Choose profile')+'، '+tech+'، '+subtitle,
      testID:'ava-pick-profile-'+i,
    };
  }):[];
  const singleColumnLibrary = screenWidth < 356 || fontScale > 1.25;
  const bulkRespondedCount = bulkResultsCurrent
    ? Object.values(probeBulk.results).filter(result => result.status === 'success').length
    : 0;
  const bulkProgressRatio = probeBulk.progress.total > 0
    ? Math.min(1, probeBulk.progress.completed / probeBulk.progress.total)
    : 0;
  const libraryLayoutRows = React.useMemo(() => {
    const out: Array<{kind:'info';item:(typeof sortedLibraryRows)[number]} | {kind:'pair';items:Array<(typeof sortedLibraryRows)[number]>}> = [];
    for (const entry of sortedLibraryRows) {
      if (entry.row.kind === 'INFO') {
        out.push({kind:'info',item:entry});
      } else if (singleColumnLibrary) {
        out.push({kind:'pair',items:[entry]});
      } else {
        const last = out[out.length - 1];
        if (last && last.kind === 'pair' && last.items.length === 1) last.items.push(entry);
        else out.push({kind:'pair',items:[entry]});
      }
    }
    return out;
  }, [sortedLibraryRows, singleColumnLibrary]);

  const displayState = dns.phase==='connected' ? dnsText(language,'on') : dnsLive ? tr("در حال اتصال…") : checking ? tr("در حال بررسی…") : pending && !liveConnection ? tr("در حال اتصال…") : message(phaseLabel[currentPhase]);
  const dashboardHome=screen==='home';
  const dashboardConnecting=!isConnected&&(pending||currentPhase==='connecting'||currentPhase==='reconnecting'||dns.phase==='connecting');
  const dashboardFailed=currentPhase==='failed'&&!isConnected&&!dashboardConnecting;
  const dashboardStatus=checking?displayState:isConnected?tx('متصل','Connected'):dashboardConnecting?tx('در حال اتصال…','Connecting…'):
    dashboardFailed?displayState:tx('قطع است','Disconnected');
  const dashboardCountry=mapConnected&&country?serverCountryName(language,country):'';
  const dashboardMeta=isConnected?[
    dnsLive?'Just DNS':dashboardCountry,
    !dnsLive&&typeof activeLatency==='number'?activeLatency.toLocaleString(locale)+' ms':
      !dnsLive&&activeLatency==='loading'?tx('در حال تست تأخیر…','Testing latency…'):'',
  ].filter(Boolean).join(' · ')||(!dnsLive&&exitLocation?tx('موقعیت خروجی نامشخص است','Exit location unavailable'):''):
    dashboardConnecting?tx('در حال برقراری تونل امن…','Establishing secure tunnel…'):
    dashboardFailed?tx('برای تلاش دوباره، گوی را لمس کن','Tap the orb to try again'):
    tx('برای اتصال، گوی را لمس کن','Tap the orb to connect');
  const dashboardServer=dnsLive?dns.resolver||'Just DNS':
    configName||
    (liveConnection?activeLabel||'':tx('کانفیگ انتخاب نشده','No profile selected'));
  const dashboardChoose=!inFlight&&(!liveConnection||activeEngine==='xray'&&states.xray==='connected'&&rows.length>0)?
    (liveConnection?openLibrary:source==='subscription'&&rows.length?openProfilePicker:engine==='xray'&&cap.xray?(configName?openProfilePicker:openAdd):
      engine==='wireguard'?openLibrary:()=>go('protocols')):undefined;
  const notices=<>
    {!!error && <View style={styles.errorCard}><Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text></View>}
    {engine === 'anyconnect' && !!ocNotice && <Text style={styles.note} accessibilityLiveRegion="polite">{ocNotice}</Text>}
  </>;
  const vpnToolbar=<View style={[styles.topRow,styles.toolbar]}>
      <View style={styles.brandLockup}><Image source={require('./assets/avatun-logo.png')} accessible={false} style={[styles.brandMark,compactToolbar && {width:28,height:28}]} /><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.82} style={styles.brand}>AvaRoute</Text></View>
      <View style={styles.toolbarActions}>
        {!!native.xray && <>
          <Pressable testID="ava-quick-add" accessibilityRole="button" accessibilityLabel={tx('افزودن لینک یا اشتراک','Add link or subscription')}
            disabled={inFlight} onPress={()=>openAdd(screen==='subscriptions'?'subscriptions':'home')} style={({pressed})=>[styles.toolbarIcon,styles.subscriptionAction,pressed&&!inFlight&&styles.pressed,inFlight&&styles.disabled]}>
            <Svg accessible={false} width={20} height={20} viewBox="0 0 24 24"><Path d="M12 5v14M5 12h14" fill="none" stroke={palette.accent} strokeWidth={1.9} strokeLinecap="round"/></Svg>
          </Pressable>
          <Pressable testID="ava-manage-subscriptions" accessibilityRole="button" accessibilityLabel={tx('مدیریت اشتراک‌ها','Manage subscriptions')}
            disabled={inFlight} onPress={openSubscriptions} style={({pressed})=>[styles.toolbarIcon,pressed&&!inFlight&&styles.pressed,inFlight&&styles.disabled]}>
            <Svg accessible={false} width={19} height={19} viewBox="0 0 24 24"><Path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1" fill="none" stroke={palette.ink} strokeWidth={1.8} strokeLinecap="round"/></Svg>
          </Pressable>
        </>}
        <Pressable accessibilityRole="button" accessibilityLabel={tr("رفتن به حالت مدیر سرور")} accessibilityState={{disabled:inFlight}} disabled={inFlight} onPress={openManager} style={({pressed})=>[styles.compact,styles.managerButton,compactToolbar && {minWidth:48},pressed&&!inFlight&&styles.pressed,inFlight && styles.disabled]}>{compactToolbar ? <Svg width={18} height={18} viewBox="0 0 24 24" accessible={false}><Path d="M4 4h16v6H4zM4 14h16v6H4zM7 7h1m-1 10h1" fill="none" stroke={palette.ink} strokeWidth={1.8} strokeLinecap="round"/></Svg> : <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.85} style={[styles.compactText,styles.managerLabel]}>{tr("مدیر")}</Text>}</Pressable>{settingsButton}</View>
    </View>;
  return <VpnStyles.Provider value={styles}><SafeAreaView style={[styles.safe,dashboardHome&&styles.dashboardSafe]}>
    {mapVisible?<HomeMap palette={palette} country={mapConnected?country:null} approximate={flagBased} referenceMode={dashboardHome}/>:!dashboardHome&&<ScreenHalo palette={palette} />}
    <StatusBar style={palette.isDark ? 'light' : 'dark'} />
    {vpnToolbar}
    {visible && dashboardHome && <AvaAppUpdateBanner updater={updates} palette={palette} language={language}
      onView={()=>{setSettingsFromUpdate(true);setSettingsOpen(true);}} />}
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <ScrollView ref={viewport} onLayout={dashboardHome?e=>{const h=Math.round(e.nativeEvent.layout.height);setDashboardViewport(prev=>Math.abs(prev-h)<1?prev:h);}:undefined} contentContainerStyle={[styles.page, screen === 'home' && styles.homePage,dashboardHome&&styles.dashboardScroll]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={!dashboardHome}>
      {screen !== 'home' && <View style={styles.screenHeading}>
        <View style={styles.fill}>
          <Text accessibilityRole="header" style={styles.title}>{screen === 'dns' ? 'Just DNS' : screen === 'protocols' ? tr("نوع اتصال") : screen === 'add' ? tx('افزودن لینک یا کانفیگ','Add link or profile') : screen === 'subscriptions' ? tx('اشتراک‌ها','Subscriptions') : screen === 'library' ? (pickingProfile?tx('انتخاب کانفیگ','Choose profile'):tx('کانفیگ‌ها و اشتراک‌ها','Profiles and subscriptions')) : (activeLabel || tr("تنظیم اتصال"))}</Text>
          {screen === 'protocols' && <Text style={styles.note}>{tr("پروتکل رو انتخاب کن؛ تا «اتصال» رو نزنی VPN شروع نمی‌شه.")}</Text>}
        </View>
        <HeaderControl label={tr("بازگشت")} icon="back" rtl={rtl} palette={palette} disabled={inFlight}
          accessibilityLabel={(screen === 'setup' && (setupOrigin === 'add' || setupOrigin === 'protocols') || screen === 'dns' && !dnsLive) ? (screen==='dns'&&dnsOrigin==='add'?tx('بازگشت به افزودن لینک یا کانفیگ','Back to adding a link or profile'):tr("بازگشت به پروتکل‌ها")) : screen === 'setup' && setupOrigin === 'library' ? tr("بازگشت به کانفیگ‌ها") : tr("بازگشت به اتصال")}
          onPress={() => {
            if(screen==='setup')backFromSetup();
            else if(screen==='add'){setQuickInput('');setQrNotice(null);setError('');go(quickReturn);}
            else if(screen==='subscriptions'&&draft){setDraft(null);setError('');}
            else if(screen==='subscriptions'&&storedAccount){setStoredAccount(null);setError('');}
            else {setDraft(null);setQrNotice(null);setError('');go(screen === 'dns' && !dnsLive ? dnsOrigin : 'home');}
          }}/>
      </View>}
      {!dashboardHome&&notices}
      {screen==='add'&&!!native.xray&&<View style={styles.card}>
        <Text accessibilityRole="header" style={styles.cardTitle}>{tx('ورود سریع لینک','Quick link import')}</Text>
        <Text style={styles.note}>{tx('لینک ساب یا کانفیگ تکی رو اینجا بچسبون. نوع لینک خودکار تشخیص داده می‌شه.','Paste a subscription or a single-profile link. Its type is detected automatically.')}</Text>
        <Text style={styles.note}>{tx('در دریافت اشتراک، یک شناسهٔ ثابت مخصوص همان سرور (HWID)، نوع سیستم‌عامل و مدل دستگاه ارسال می‌شود؛ نه سریال یا IMEI گوشی. لینک HTTPS امن‌تر است.','Subscription requests include a stable server-specific device ID (HWID), OS and device model, not the hardware serial or IMEI. Prefer HTTPS links.')}</Text>
        <Input label={tx('لینک یا متن کانفیگ','Link or profile text')} placeholder="http(s)://… / vless://…" value={quickInput} change={value=>{setQuickInput(value);setError('');setQrNotice(null);}}
          max={32768} editable={!inFlight} ltr submit={quickKind&&!inFlight?()=>void submitQuick():undefined}
          clearLabel={quickInput&&!inFlight?tx('پاک کردن','Clear'):undefined}
          onClear={()=>{setQuickInput('');setError('');setQrNotice(null);}}/>
        {!!quickInput.trim()&&<View accessibilityLiveRegion="polite" style={[styles.detectBadge,quickKind?styles.detectValid:styles.detectInvalid]}>
          <Svg accessible={false} width={15} height={15} viewBox="0 0 24 24">
            <Path d={quickKind?'M5 13l4 4L19 7':'M12 8v5m0 3.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z'}
              fill="none" stroke={quickKind?palette.accent:palette.danger} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"/>
          </Svg>
          {quickProfile ? <View style={{flex:1,minWidth:0,gap:2}}>
            <Text style={[styles.detectText,styles.detectValidText,{flex:0,fontSize:14,fontWeight:'700'}]}>{subscriptionProtocolLabel(quickProfile.kind)}</Text>
            <Text style={[styles.small,{textAlign:rtl?'right':'left',writingDirection:'auto',color:palette.ink}]} numberOfLines={2}>{profileSubtitle(quickProfile)}</Text>
          </View> : <Text style={[styles.detectText,quickKind?styles.detectValidText:styles.error]}>
            {quickKind?.kind==='subscription'?providerLabel(quickKind.provider):quickKind?.kind==='profile'?tx('کانفیگ تکی','Single profile'):tx('لینک یا کانفیگ معتبر نیست.','This link or profile is not valid.')}
          </Text>}
        </View>}
        {/^naive\+https:\/\//i.test(quickInput.trim())&&<Text style={styles.note}>{tx('نیازمند هستهٔ Cronet؛ فقط TCP و DNS تونلی. بقیه UDP مسدود است.','Requires Cronet; TCP only, DNS through the tunnel; other UDP blocked.')}</Text>}
        {/^naive\+quic:\/\//i.test(quickInput.trim())&&<Text style={styles.note}>{tx('نسخهٔ QUIC در این بیلد پشتیبانی نمی‌شود.','The QUIC variant is not supported in this build.')}</Text>}
        {liveConnection&&<Text style={styles.note}>{tx('اتصال فعلی بدون تغییر می‌مونه. مورد جدید فقط ذخیره می‌شه.','Your current connection stays unchanged. New items are saved without switching.')}</Text>}
        <Action label={quickKind?.kind==='subscription'&&!liveConnection?tx('افزودن و دریافت کانفیگ‌ها','Add and download profiles'):tr("ذخیره")}
          disabled={!quickKind||inFlight} onPress={()=>void submitQuick()}/>
        {quickKind?.kind==='subscription'&&!liveConnection&&<Action secondary label={tx('ذخیره بدون دریافت','Save without downloading')}
          disabled={inFlight} onPress={()=>void submitQuick(true)}/>}
        {nativeQr&&<View style={[styles.libraryActions,stackLibraryControls&&styles.libraryStack]}>
          <LibraryAction icon="add" label={tr("اسکن QR")} disabled={inFlight} onPress={()=>void scanQr()}/>
          {!!nativeQr.scanImage&&<LibraryAction icon="saved" label={tr("QR از تصویر")} disabled={inFlight} onPress={()=>void scanQr(true)}/>}
        </View>}
        {!!qrNotice&&<Text accessibilityLiveRegion="polite" style={qrNotice.error?styles.error:styles.note}>{qrNotice.text}</Text>}
      </View>}
      {screen==='add'&&!checking&&<Text accessibilityRole="header" style={styles.sectionHeading}>{tx('پروتکل‌های دیگر','Other protocols')}</Text>}
      {screen==='subscriptions'&&storedAccount&&<>
        <View style={[styles.libraryActions,stackLibraryControls&&styles.libraryStack]}>
          <LibraryAction icon="saved" label={tx('بازگشت به اشتراک‌ها','Back to subscriptions')} onPress={()=>setStoredAccount(null)}/>
        </View>
        <Text accessibilityRole="header" style={styles.cardTitle}>{storedAccount.label}</Text>
        <AvaAccountStrip key={storedAccount.id} url={storedAccount.url} language={language} palette={palette} inset={false}/>
      </>}
      {screen==='subscriptions'&&!storedAccount&&<View style={styles.card}>
        <View style={[styles.libraryActions,stackLibraryControls&&styles.libraryStack]}>
          <LibraryAction icon="add" primary label={tx('افزودن اشتراک','Add subscription')} disabled={inFlight||!!draft} onPress={()=>openAdd('subscriptions')}/>
          <LibraryAction icon="refresh" label={tx('تازه‌سازی فهرست','Reload list')} disabled={inFlight||!!draft} onPress={()=>{setSubscriptionNameRefresh(n=>n+1);void loadSaved(false);}}/>
        </View>
        {savedBusy&&<View style={styles.loadingState} accessibilityLiveRegion="polite"><ActivityIndicator color={palette.accent}/></View>}
        {!savedBusy&&!subscriptions.length&&!draft&&<View style={styles.emptyState}>
          <Svg accessible={false} width={28} height={28} viewBox="0 0 24 24">
            <Path d="M4 7h16M4 12h16M4 17h10" fill="none" stroke={palette.muted} strokeWidth={1.8} strokeLinecap="round"/>
          </Svg>
          <Text style={styles.emptyTitle}>{tx('هنوز اشتراکی ذخیره نشده.','No saved subscriptions yet.')}</Text>
          <Text style={styles.emptyNote}>{tx('برای شروع یک لینک اشتراک یا QR اضافه کن.','Add a subscription link or scan a QR code to get started.')}</Text>
        </View>}
        {draft?.kind==='subscription'?<>
          <Input label={tx('نام اشتراک','Subscription name')} value={draft.label} change={label=>setDraft({...draft,label})} max={100} editable={!inFlight}/>
          <Input label={tx('لینک اشتراک','Subscription link')} value={draft.value} change={value=>setDraft({...draft,value})} max={8192} editable={!inFlight} ltr/>
          <Action label={tr("ذخیره")} disabled={inFlight||!draft.label.trim()||classifyQuickImport(draft.value)?.kind!=='subscription'} onPress={()=>void saveDraft()}/>
          <Action secondary label={tr("انصراف")} disabled={inFlight} onPress={()=>{setDraft(null);setError('');}}/>
        </>: subscriptions.slice(0,visibleSubscriptions).map(item=>{
          const active=source==='subscription'&&item.id===activeSaved;
          const name=panelNames[item.id]||subscriptionName(item.label);
          const isAva=item.provider==='ava'||item.provider==='ava_mmd';
          const primaryActions=[
            {key:'open',label:active?tx('نمایش کانفیگ‌ها','View profiles'):tr("انتخاب"),disabled:inFlight||liveConnection,run:()=>void openSaved(item),primary:true},
            ...(isAva?[{key:'account',label:tx('وضعیت','Status'),disabled:inFlight,run:()=>void showStoredAccount(item),accent:true}]:[]),
            ...(active?[{key:'refresh',label:tx('به‌روزرسانی','Refresh'),disabled:inFlight||liveConnection,run:()=>void openSaved(item,false,true)}]:[]),
          ];
          const utilityActions=[
            {key:'edit',label:tr("ویرایش"),disabled:inFlight||liveConnection&&active,run:()=>void openSaved(item,true)},
            ...(nativeQr?[{key:'qr',label:tx('کد QR','QR code'),disabled:inFlight,run:()=>void savedQr(item)}]:[]),
            {key:'delete',label:tr("حذف"),disabled:inFlight||liveConnection&&active,run:()=>deleteSaved(item),danger:true},
          ];
          return <View key={item.id} style={[styles.subRow,active&&styles.selectedSubRow]}>
            <View style={styles.subscriptionInfo}>
              <View style={styles.subscriptionHeaderRow}>
                <Text numberOfLines={2} style={[styles.subscriptionName,styles.subscriptionCopy]}>{name}</Text>
                {active&&<View style={styles.selectedPill}>
                  <Text style={styles.selectedPillText}>{tx('انتخاب‌شده','Selected')}</Text>
                </View>}
              </View>
              <Text style={[styles.small,styles.subscriptionCopy]}>{providerLabel(item.provider)}</Text>
            </View>
            <View style={[styles.subscriptionButtons,stackLibraryControls&&styles.libraryStack]}>
              {primaryActions.map(action=><Pressable key={action.key} accessibilityRole="button"
                testID={action.key==='account'?'ava-subscription-account-'+item.provider:undefined}
                accessibilityLabel={action.label+(rtl?'، ':', ')+name} accessibilityState={{disabled:action.disabled}}
                onPress={action.run} disabled={action.disabled}
                style={({pressed})=>[styles.compact,styles.subscriptionButton,stackLibraryControls&&styles.subscriptionButtonStacked,
                  action.primary&&styles.subscriptionPrimary,action.accent&&styles.subscriptionAction,
                  pressed&&!action.disabled&&styles.pressed,action.disabled&&styles.disabled]}>
                <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.compactText,styles.subscriptionButtonLabel,action.primary&&styles.subscriptionPrimaryText]}>{action.label}</ControlLabel>
              </Pressable>)}
            </View>
            <View style={[styles.subscriptionUtilities,stackLibraryControls&&styles.libraryStack]}>
              {utilityActions.map(action=><Pressable key={action.key} accessibilityRole="button"
                accessibilityLabel={action.label+(rtl?'، ':', ')+name} accessibilityState={{disabled:action.disabled}}
                onPress={action.run} disabled={action.disabled}
                style={({pressed})=>[styles.compact,styles.subscriptionUtility,stackLibraryControls&&styles.subscriptionButtonStacked,
                  action.danger&&styles.dangerAction,pressed&&!action.disabled&&styles.pressed,action.disabled&&styles.disabled]}>
                <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.compactText,styles.subscriptionButtonLabel,action.danger&&styles.dangerActionText]}>{action.label}</ControlLabel>
              </Pressable>)}
            </View>
          </View>;
        })}
        {!draft&&subscriptions.length>visibleSubscriptions&&<Action secondary label={tx('نمایش اشتراک‌های بیشتر','Show more subscriptions')}
          disabled={inFlight} onPress={()=>setVisibleSubscriptions(n=>n+40)}/>}
        {!!qrNotice&&<Text accessibilityLiveRegion="polite" style={qrNotice.error?styles.error:styles.note}>{qrNotice.text}</Text>}
      </View>}
      {screen === 'dns' && <JustDns language={language} palette={palette} status={dns} host={dnsDraft} setHost={setDnsDraft} blocked={!!activeEngine || !!recentlySubmitted.current} busy={pending||checking} toggle={toggleDns}/>}
      {dashboardHome&&<>
        <View key={checking?'initial-prelude':'restored-prelude'} onLayout={e=>{const h=Math.round(e.nativeEvent.layout.height);setDashboardPreludeHeight(prev=>Math.abs(prev-h)<1?prev:h);if(!checking)setDashboardPreludeMeasured(true);}}>
          {!!refetchUrl&&source==='subscription'&&<View testID="ava-dashboard-top-account">
            <AvaAccountStrip key={activeSaved||'subscription'} url={refetchUrl} language={language} palette={palette} translucent={mapBackground} enabled={visible}
              ordinary={!isAvaIssuedLink(refetchUrl)?ordinaryUsage:undefined}/>
          </View>}
          {notices}
        </View>
        <AvaNeonDashboard palette={palette} rtl={rtl} status={dashboardStatus} meta={dashboardMeta} metaCountry={dashboardCountry?country:null}
          viewportHeight={dashboardViewport} topInset={dashboardPreludeHeight} opaqueFallback={!mapBackground}
          serverLabel={tx('سرور','Server')} serverName={dashboardServer} protocolLabel={dashboardProtocol}
          connected={isConnected} connecting={dashboardConnecting} failed={dashboardFailed}
          latencyPending={activeLatency==='loading'} located={!!dashboardCountry&&!flagBased} blocked={liveConnection?pending:inFlight}
          powerLabel={powerLabel} pickLabel={tx('انتخاب کانفیگ','Choose profile')} onPower={powerAction}
          onChoose={dashboardChoose}
          onEdit={!inFlight&&!liveConnection&&activeSaved?(source==="subscription"&&((selectedNative??selected)!==null)?()=>void openRowEditor((selectedNative??selected)!):source==="single"?()=>{const item=saved.find(item=>item.id===activeSaved);if(item)void openSingleEditor(item);}:undefined):undefined}
          editLabel={tr("ویرایش")}
          onProbe={isConnected&&!dnsLive&&currentEngine==='xray'&&activeLatency!=='loading'?()=>void refreshActiveLatency():undefined}
          probeLabel={tx('تست دوبارهٔ تأخیر','Test latency again')}
          downLabel={tx('دانلود','Download')} upLabel={tx('آپلود','Upload')}
          history={history} locale={locale}/>
        <View style={[styles.dashboardTools,screenWidth<=375&&styles.dashboardToolsNarrow]}>
          <Action secondary label={tr("نوع اتصال")+(activeLabel?' · '+activeLabel:'')}
            disabled={inFlight||liveConnection&&!dnsLive} onPress={()=>{setError('');go(dnsLive?'dns':'protocols');}}/>
          {(engine==='xray'||engine==='wireguard')&&!liveConnection&&<Action secondary
            label={engine==='wireguard'?tr("پروفایل‌های WireGuard"):tr("کانفیگ‌های ذخیره‌شدهٔ Xray")}
            disabled={inFlight} onPress={openLibrary}/>}
          {engine==='openvpn'&&savedOvpn&&!liveConnection&&<Action secondary
            label={componentText(language,"ویرایش پروفایل OpenVPN")} disabled={inFlight}
            onPress={()=>changeEngine('openvpn','setup','home')}/>}
          {currentEngine==='ikev2'&&currentPhase==='failed'&&!liveConnection&&
            <Text style={styles.note} accessibilityLiveRegion="polite">{ikeExplanation}</Text>}
        </View>
      </>}
      {checking && <ActivityIndicator color={palette.accent} />}
      {!checking && (screen === 'add' || screen === 'protocols') && <VpnProtocolDesign rtl={rtl} palette={palette}
        selectedLabel={tr("انتخاب فعلی")} unavailableLabel={tr("در این دستگاه در دسترس نیست")}
        selection={screen === 'protocols'}
        items={[...engines.map(([id,title]) => ({id,title,subtitle:mmdRowsFor(id).length?tx('کانفیگ از ساب: ','Subscription profiles: ')+mmdRowsFor(id).length.toLocaleString(locale):message(protocolHint[id]),selected:screen === 'protocols' && engine === id,disabled:inFlight||liveConnection,available:cap[id]||(id==='ssh'&&cap.mmdssh)})),
          ...(Platform.OS==='android' ? [{id:'just-dns' as const,title:'Just DNS',subtitle:dnsText(language,'card'),available:dns.supported,disabled:inFlight||liveConnection}] : [])]}
        onSelect={id=>{
          if(id==='just-dns') {setError('');setDnsOrigin(screen==='add'?'add':'protocols');go('dns');}
          else if(mmdRowsFor(id).length)changeEngine(id,'setup',screen==='protocols'?'protocols':'add');
          else if(id==='openvpn') changeEngine(id,savedOvpn?.canConnect?'home':'setup',screen==='protocols'?'protocols':'add');
          else changeEngine(id,screen === 'protocols' ? 'home' : 'setup');
        }}/>}
      {!checking && screen === 'library' && (engine === 'xray'||pickingProfile) && <>
        {(!pickingProfile||!rows.length)&&<View style={styles.homeLinks}>
          <View style={[styles.libraryActions,stackLibraryControls&&styles.libraryStack]}>
            <LibraryAction icon="add" primary label={tr("افزودن کانفیگ")} disabled={inFlight || !!draft} onPress={() => changeEngine('xray','setup','library')} />
            <LibraryAction icon="saved" selected={savedOpen} label={savedOpen ? tr("بستن ذخیره‌شده‌ها") : tr("ذخیره‌شده‌ها")} disabled={inFlight || !!draft} onPress={() => savedOpen ? setSavedOpen(false) : void loadSaved()} />
          </View>
          {activeEngine === 'xray' && <Action secondary label={tx('قطع VPN','Disconnect VPN')} disabled={inFlight} onPress={() => void disconnect()} />}
          {savedSubscription && !rows.length && <Action label={tr("دریافت کانفیگ‌های ساب ذخیره‌شده")} disabled={inFlight} onPress={() => void importSubscription(refetchUrl,activeSaved!)} />}
        </View>}
            {savedOpen && (!pickingProfile||!rows.length) && <View style={styles.card}>
              <Text accessibilityRole="header" style={styles.cardTitle}>{tr("پروفایل‌ها و ساب‌ها")}</Text>
              <Text style={styles.note}>{tr("فقط روی همین دستگاه و به‌شکل رمزگذاری‌شده.")}</Text>
              {savedBusy && <ActivityIndicator color={palette.accent} />}
              {!savedBusy && !saved.length && !draft && <Text style={styles.note}>{tr("هنوز چیزی ذخیره نشده.")}</Text>}
              {draft ? <>
                <Input label={tr("نام مورد ذخیره‌شده")} value={draft.label} change={label => setDraft({...draft,label})} max={100} />
                <Input label={draft.kind === 'subscription' ? tr("لینک ساب ذخیره‌شده") : tr("محتوای کانفیگ ذخیره‌شده")} value={draft.value} change={value => setDraft({...draft,value})} max={draft.kind === 'subscription' ? 8192 : 32768} ltr />
                <Action label={tr("ذخیره")} disabled={savedBusy || !draft.label.trim() || !draft.value.trim()} onPress={() => void saveDraft()} />
                <Action secondary label={tr("انصراف")} disabled={savedBusy} onPress={() => setDraft(null)} />
              </> : saved.map(item => <View key={item.id} style={styles.subRow}>
                <Pressable accessibilityRole="button" disabled={savedBusy} onPress={() => void openSaved(item)} onLongPress={()=>void openSaved(item,true)} style={styles.savedName}>
                  <Text style={[styles.engineLabel,styles.subscriptionCopy]} numberOfLines={2}>{item.label}</Text>
                  <Text style={[styles.small,styles.subscriptionCopy]}>{item.kind === 'subscription' ? tr("ساب") : tr("کانفیگ")}</Text>
                </Pressable>
                <View style={[styles.engines, styles.savedActions]}>
                  {item.kind === 'subscription' && <Pressable accessibilityRole="button"
                    accessibilityLabel={tr("انتخاب ساب ") + item.label}
                    accessibilityState={{selected: source === 'subscription' && activeSaved === item.id, disabled: savedBusy || pending || qrBusy || loadingSub || probeBulk.running}}
                    disabled={savedBusy || pending || qrBusy || loadingSub || probeBulk.running}
                    onPress={() => void openSaved(item)}
                    style={[styles.engine,styles.compact,styles.savedCompact,source === 'subscription' && activeSaved === item.id && styles.selected]}>
                    <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={styles.compactText}>{source === 'subscription' && activeSaved === item.id ? tr("انتخاب شد") : tr("انتخاب")}</ControlLabel>
                  </Pressable>}
                  <Pressable accessibilityRole="button" accessibilityLabel={tr("ویرایش ") + item.label} disabled={savedBusy} onPress={() => void openSaved(item, true)} style={[styles.engine,styles.compact,styles.savedCompact]}><ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={styles.compactText}>{tr("ویرایش")}</ControlLabel></Pressable>
                  {nativeQr && <Pressable accessibilityRole="button" accessibilityLabel={'QR ' + item.label} disabled={qrBusy || savedBusy || probeBulk.running || pending || testing} onPress={() => void savedQr(item)} style={[styles.engine,styles.compact,styles.savedCompact]}><ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={styles.compactText}>QR</ControlLabel></Pressable>}
                  <Pressable accessibilityRole="button" accessibilityLabel={tr("حذف ") + item.label} disabled={savedBusy} onPress={() => deleteSaved(item)} style={[styles.engine,styles.compact,styles.savedCompact,styles.dangerAction]}><ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.compactText,styles.dangerActionText]}>{tr("حذف")}</ControlLabel></Pressable>
                </View>
              </View>)}
            </View>}
              {showImportedRows&&rows.length>0&&pickingProfile&&<>
                <View style={[styles.card,styles.librarySummary]}>
                  <View style={styles.libraryHeading}>
                    <Text style={[styles.libraryHint,styles.fill]}>{libraryCounts.available ? tx('یک کانفیگ انتخاب کن؛ اتصال از صفحهٔ اصلی شروع می‌شود.','Choose a profile, then connect from the home screen.') : tx('این ساب کانفیگ قابل‌اتصال روی این دستگاه ندارد.','This subscription has no profiles that can connect on this device.')}</Text>
                    {libraryCounts.total>0&&<View style={styles.libraryCounter}>
                      <Text style={styles.libraryCounterLabel}>{libraryCounts.available.toLocaleString(locale)}{libraryCounts.available!==libraryCounts.total?' / '+libraryCounts.total.toLocaleString(locale):''} {tr('کانفیگ')}</Text>
                    </View>}
                  </View>
                  <View style={styles.libraryActions}>
                    <LibraryAction icon={probeBulk.running?'stop':'latency'} primary={!probeBulk.running} danger={probeBulk.running}
                      label={probeBulk.cancelling ? tr("در حال توقف…") : probeBulk.running ? tr('توقف تست لیست') : tr('تست همه')}
                      disabled={probeBulk.cancelling || pending || loadingSub || testing || (!probeBulk.running && !libraryCounts.available)}
                      onPress={() => probeBulk.running ? probeBulk.cancel() : void startBulk()} />
                  </View>
                  {probeFeedback?.entry === -1 && <Text style={styles.error} accessibilityLiveRegion="polite">{probeFeedback.text}</Text>}
                  {bulkResultsCurrent && <>
                    {probeBulk.running && <View style={styles.bulkProgressTrack} importantForAccessibility="no">
                      <View style={[styles.bulkProgressFill,{width:`${Math.max(4,bulkProgressRatio*100)}%`}]} />
                    </View>}
                    <Text style={styles.libraryHint} accessibilityLiveRegion="polite">
                      {probeBulk.progress.completed.toLocaleString(locale)}{tr(" از ")}{probeBulk.progress.total.toLocaleString(locale)}{tr(" بررسی شد")}
                      {!probeBulk.running && probeBulk.progress.completed > 0 ? ' · ' + bulkRespondedCount.toLocaleString(locale) + tr(" پاسخ داد") : ''}
                    </Text>
                  </>}
                  {profileTiles.length > 1 && <View accessibilityRole="radiogroup" style={[styles.librarySort,stackLibraryControls&&styles.libraryStack]}>
                    {([['original','ترتیب ساب'],['name','نام'],['delay','ترتیب تأخیر']] as const).map(([kind,label]) =>
                      <Pressable key={kind} accessibilityRole="radio" accessibilityState={{checked: sort === kind}}
                        onPress={() => setSort(kind)} style={[styles.librarySortOption,sort===kind&&styles.librarySortActive]}>
                        <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.82} style={[styles.libraryControlLabel,sort===kind&&styles.libraryCounterLabel]}>{tr(label)}</ControlLabel>
                      </Pressable>)}
                  </View>}
                </View>
                <SubscriptionProfileGrid items={profileTiles} palette={palette} rtl={rtl} onPick={chooseSubscriptionProfile} onEdit={i=>void openRowEditor(i)} editLabel={tr("ویرایش")}
                  selectedLabel={tx('انتخاب فعلی','Current selection')}
                  unavailableLabel={tx('در این دستگاه در دسترس نیست','Unavailable on this device')}/>
                {libraryEntries.length>visibleRows&&<Action secondary label={tr('نمایش کانفیگ‌های بیشتر')} onPress={()=>setVisibleRows(visibleRows+35)}/>}
              </>}
              {showImportedRows && rows.length > 0 && !pickingProfile && <>
                <View style={[styles.card,styles.librarySummary]}>
                  <View style={styles.libraryHeading}>
                    <Text accessibilityRole="header" style={[styles.cardTitle,styles.libraryHeadingTitle]}>{tr('کانفیگ‌های این ساب')}</Text>
                    <View style={styles.libraryCounter}>
                      <Text style={styles.libraryCounterLabel}>{libraryCounts.total.toLocaleString(locale)} {tr('کانفیگ')}</Text>
                    </View>
                  </View>
                  {libraryCounts.available!==libraryCounts.total && <Text style={styles.libraryHint}>{libraryCounts.available.toLocaleString(locale)}{tr(' قابل انتخاب')}</Text>}
                  {librarySelection && <Text numberOfLines={2} style={styles.libraryHint}>{tr('انتخاب فعلی: ')}{librarySelection}</Text>}
                  <View style={[styles.libraryActions,stackLibraryControls&&styles.libraryStack]}>
                    <LibraryAction icon="refresh" label={tr("به‌روزرسانی ساب")} disabled={loadingSub || pending || testing || probeBulk.running || !refetchUrl} onPress={() => void importSubscription(refetchUrl)} />
                    <LibraryAction icon={probeBulk.running?'stop':'latency'} primary={!probeBulk.running} danger={probeBulk.running} label={probeBulk.cancelling ? tr("در حال توقف…") : probeBulk.running ? tr("توقف تست لیست") : tr('تست همه')} disabled={probeBulk.cancelling || pending || loadingSub || testing || (!probeBulk.running && !libraryCounts.available)} onPress={() => probeBulk.running ? probeBulk.cancel() : void startBulk()} />
                  </View>
                  {probeFeedback?.entry === -1 && <Text style={styles.error} accessibilityLiveRegion="polite">{probeFeedback.text}</Text>}
                  {bulkResultsCurrent && <>
                    {probeBulk.running && <View style={styles.bulkProgressTrack} importantForAccessibility="no">
                      <View style={[styles.bulkProgressFill,{width:`${Math.max(4,bulkProgressRatio*100)}%`}]} />
                    </View>}
                    <Text style={styles.libraryHint} accessibilityLiveRegion="polite">{probeBulk.progress.completed.toLocaleString(locale)}{tr(" از ")}{probeBulk.progress.total.toLocaleString(locale)}{tr(" بررسی شد")}{!probeBulk.running && probeBulk.progress.completed > 0 ? ' · ' + bulkRespondedCount.toLocaleString(locale) + tr(" پاسخ داد") : ''}</Text>
                  </>}
                  <View accessibilityRole="radiogroup" style={[styles.librarySort,stackLibraryControls&&styles.libraryStack]}>
                    {([['original','ترتیب ساب'],['name','نام'],['delay','ترتیب تأخیر']] as const).map(([kind,label]) =>
                      <Pressable key={kind} accessibilityRole="radio" accessibilityState={{checked: sort === kind}}
                        onPress={() => setSort(kind)} style={[styles.librarySortOption,sort===kind&&styles.librarySortActive]}>
                        <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.82} style={[styles.libraryControlLabel,sort===kind&&styles.libraryCounterLabel]}>{tr(label)}</ControlLabel>
                      </Pressable>)}
                  </View>
                  <Text style={styles.libraryHint}>{tr('لمس: اتصال. برای تست یا اشتراک‌گذاری، سوایپ کن یا نگه دار.')}</Text>
                </View>
                <View style={styles.libraryGrid}>
                {libraryLayoutRows.map(layoutRow => {
                  if (layoutRow.kind === 'info') {
                    const {row,i} = layoutRow.item;
                    return <View key={'info-'+i} style={styles.libraryInfoBanner}>
                      <Text style={styles.libraryName} numberOfLines={2}>{row.name}</Text>
                      <Text style={styles.libraryHint}>{tx('اطلاعات اشتراک؛ قابل اتصال یا تست نیست','Subscription info; not a connection profile')}</Text>
                    </View>;
                  }
                  return <View key={'row-'+layoutRow.items[0].i} style={styles.libraryGridRow}>
                    {layoutRow.items.map(({row,i})=>{
                      const selectable = row.profile !== null;
                      const telegramLink=telegramProxyLink(row);
                      const smartDns=smartDnsEndpoint(row);
                      const imported=mmdEngine(row);
                      const canUseImported=!!imported&&cap[imported]&&!!parseSubscriptionNativeArgs(row);
                      const isSelected = selected === i||selectedNative===i;
                      const revealed = swipeRow?.index === i && selectable ? swipeRow.side : null;
                      const entryIsConnected = states.xray === 'connected' && connectedEntry === i;
                      const entryDelay = delayFor(i);
                      const bulk = bulkResult(i);
                      const cardIcon: CardIcon = imported==='mmdssh' ? 'ssh' : imported ?? (row.profile ? 'xray' : 'profile');
                      const hasNativeArgs=!!parseSubscriptionNativeArgs(row);
                      const {base: cardSurface, border: cardBorder} = protocolCardSurface(palette, isSelected, entryIsConnected);
                      const delayText = testingEntry === i || bulk?.status === 'pending' ? tx('در حال تست…','Testing…')
                        : entryDelay !== undefined ? entryDelay.toLocaleString(locale)+' ms'
                        : delays[i] === null || bulk?.status === 'failure' ? tx('بی‌پاسخ','No response')
                        : (bulk?.status === 'cancelled'||bulk?.status === 'unsupported') ? tx('تست نشد','Not tested') : '';
                      const delayTone: LatencyTone | null = testingEntry === i || bulk?.status === 'pending' || bulk?.status === 'cancelled' ? 'muted'
                        : entryDelay !== undefined ? latencyToneForMs(entryDelay)
                        : delays[i] === null || bulk?.status === 'failure' ? 'bad' : null;
                      const delayColors = delayTone ? getLatencyColors(palette, delayTone) : null;
                      const connectedColors = getLatencyColors(palette, 'connected');
                      const unavailableReason = wrapperReason(row) ?? (smartDns ? tx('فقط DNS؛ تغییر IP عمومی ندارد','DNS only; public IP unchanged') : telegramLink ? tx('فقط پروکسی تلگرام','Telegram proxy only') : !selectable ? (
                        imported ? (!hasNativeArgs ? tx('اطلاعات اتصال این پروفایل کامل نیست.','This profile is missing required connection settings.') :
                          canUseImported ? '' : tx('موتور اتصال روی این دستگاه در دسترس نیست.','The connection engine is unavailable on this device.')) :
                        row.kind==='NAIVE' ? tx('نیازمند هستهٔ Cronet و نام کاربری بدون : است.','Requires a Cronet-enabled build and a username without a colon.') :
                        tx('در این نسخه پشتیبانی نمی‌شود یا تنظیمات کافی ندارد.','Not supported or missing required settings.')
                      ) : '');
                      const protocolTitle = subscriptionProtocolLabel(row.kind);
                      const configSubtitle = profileSubtitle(row);
                      const endpoint = subscriptionEndpointLabel(row);
                      const connectionLabel = tx('اتصال به ','Connect to ') + [protocolTitle, configSubtitle].join(' · ');
                      const a11yStatus = [entryIsConnected ? tx('متصل','Connected') : '', delayText || unavailableReason].filter(Boolean).join(' · ');
                      const details = <View style={styles.librarySquareDetails}>
                        {(entryIsConnected || isSelected) && <SelectedCheckBadge accent={entryIsConnected ? palette.success : palette.accent} actionInk={palette.actionInk} rtl={rtl} />}
                        <ProtocolCardIcon id={cardIcon} palette={palette} selected={isSelected} connected={entryIsConnected} size={singleColumnLibrary ? 34 : 28} />
                        <View style={styles.librarySquareCopy}>
                          <Text style={styles.librarySquareName} numberOfLines={2}>{protocolTitle}</Text>
                          <Text style={[styles.librarySquareSub,{writingDirection:'auto'}]} numberOfLines={1}>{configSubtitle}</Text>
                          {!!endpoint && <Text style={[styles.librarySquareSub,{writingDirection:'ltr',fontFamily:'monospace'}]} numberOfLines={1}>{endpoint}</Text>}
                          {!!unavailableReason && <Text style={styles.librarySquareSub} numberOfLines={2} accessibilityLiveRegion="polite">
                            {unavailableReason}
                          </Text>}
                        </View>
                        {selectable && (entryIsConnected || isSelected || !!delayText) && <View style={styles.librarySquarePills}>
                          {entryIsConnected && <View style={[styles.libraryPillBadge,{backgroundColor:connectedColors.bg,borderColor:connectedColors.border}]}>
                            <View style={[styles.libraryStatusDot,{backgroundColor:connectedColors.text}]} />
                            <Text numberOfLines={1} style={[styles.libraryPillText,{color:connectedColors.text,writingDirection:rtl?'rtl':'ltr'}]}>{tx('متصل','Connected')}</Text>
                          </View>}
                          {!!delayText && delayColors && <View style={[styles.libraryPillBadge,{backgroundColor:delayColors.bg,borderColor:delayColors.border}]}>
                            <Text numberOfLines={1} style={[styles.libraryPillText,{color:entryDelay!==undefined?getLatencyValueColor(palette,delayTone ?? 'good'):delayColors.text,writingDirection:entryDelay!==undefined?'ltr':rtl?'rtl':'ltr'}]}>{delayText}</Text>
                          </View>}
                          {isSelected && !entryIsConnected && !delayText && <View style={[styles.libraryPillBadge,styles.librarySelectedBadge]}>
                            <Text numberOfLines={1} style={[styles.libraryPillText,styles.librarySelectedText]}>{tx('انتخاب فعلی','Current selection')}</Text>
                          </View>}
                        </View>}
                      </View>;
                      const shareRow = () => {
                        const raw=row.profile;
                        if(!raw) return;
                        const value=xrayQrExport('profile',raw);
                        setSwipeRow(null);
                        if (!value) return;
                        Alert.alert(tr('اشتراک‌گذاری'),subscriptionProtocolLabel(row.kind),[
                          {text:tr('انصراف'),style:'cancel'},
                          {text:tr((raw.startsWith('ava-outbound:')||raw.startsWith('ava-core:')) ? 'اشتراک کانفیگ' : 'اشتراک لینک'),
                            onPress:() => {void Share.share({message:value}).catch(()=>setProbeFeedback({entry:i,
                              text:tx('اشتراک‌گذاری انجام نشد.','Could not share this profile.')}));}},
                          ...(nativeQr ? [{text:tr('نمایش QR'),onPress:()=>showQr('profile',raw)}] : []),
                        ]);
                      };
                      return <View key={i} style={[styles.rowGroup,styles.libraryGridCell]}>
                        {selectable ?
                          <XraySubscriptionGesture
                            rowStyle={[styles.librarySquareCard,!singleColumnLibrary&&styles.librarySquareAspect,{borderColor:cardBorder,borderWidth:entryIsConnected||isSelected?1.5:1,borderRadius:palette.surfaceRadius}]}
                            compact={!singleColumnLibrary}
                            selected={isSelected} revealed={revealed} disabled={inFlight}
                            surface={cardSurface} radius={palette.surfaceRadius}
                            probeColor={palette.isDark?'#148453':palette.success} probeIconColor="#ffffff"
                            shareColor={palette.accent} shareIconColor={palette.actionInk}
                            label={connectionLabel+(a11yStatus ? ', '+a11yStatus : '')}
                            hint={tx('لمس: اتصال؛ نگه داشتن: ویرایش؛ سوایپ: تست یا اشتراک‌گذاری','Tap to connect; hold to edit; swipe for test or share')}
                            probeLabel={tx('تست تأخیر','Latency test')} shareLabel={tx('اشتراک‌گذاری','Share')}
                            onConnect={() => {setSwipeRow(null);setProbeFeedback(null);void connect(undefined,undefined,i);}}
                            onProbe={() => {setSwipeRow(null);void testProfile(i);}}
                            onReveal={side => setSwipeRow(side ? {index:i,side} : null)}
                            onMore={()=>{
                              setSwipeRow(null);
                              Alert.alert(subscriptionProtocolLabel(row.kind),undefined,[
                                {text:tr('ویرایش'),onPress:()=>void openRowEditor(i)},
                                {text:tx('تست تأخیر','Latency test'),onPress:()=>void testProfile(i)},
                                {text:tr('اشتراک‌گذاری'),onPress:shareRow},
                                {text:tr('انصراف'),style:'cancel'},
                              ]);
                            }}
                            onShare={shareRow}>
                            {details}
                          </XraySubscriptionGesture> :
                          smartDns ?
                          <Pressable accessibilityRole="button" accessibilityLabel={tx("تنظیم SmartDNS","Set up SmartDNS")} disabled={inFlight||liveConnection}
                            onLongPress={()=>void openRowEditor(i)} onPress={()=>{setDnsDraft(smartDns);setDnsOrigin('library');go('dns');}}
                            style={[styles.librarySquareCard,!singleColumnLibrary&&styles.librarySquareAspect,{backgroundColor:cardSurface,borderColor:cardBorder,borderRadius:palette.surfaceRadius}]}>{details}</Pressable> :
                          telegramLink ?
                          <Pressable accessibilityRole="button" accessibilityLabel={tx("باز کردن در تلگرام","Open in Telegram")}
                            onLongPress={()=>void openRowEditor(i)} onPress={()=>void Linking.openURL(telegramLink).catch(()=>setProbeFeedback({entry:i,text:tx("تلگرام نصب نیست یا لینک باز نشد.","Telegram could not open the proxy link.")}))}
                            style={[styles.librarySquareCard,!singleColumnLibrary&&styles.librarySquareAspect,{backgroundColor:cardSurface,borderColor:cardBorder,borderRadius:palette.surfaceRadius}]}>{details}</Pressable> :
                          canUseImported ?
                          <Pressable accessibilityRole="button" accessibilityLabel={connectionLabel} accessibilityHint={tx('برای اتصال لمس کن','Tap to connect')}
                            accessibilityState={{disabled:inFlight||liveConnection}}
                            disabled={inFlight||liveConnection} onLongPress={()=>void openRowEditor(i)} onPress={()=>void connectMmd(row)}
                            style={[styles.librarySquareCard,!singleColumnLibrary&&styles.librarySquareAspect,{backgroundColor:cardSurface,borderColor:cardBorder,borderRadius:palette.surfaceRadius}]}>
                            {details}
                          </Pressable> :
                          <Pressable disabled={inFlight||(!row.profile&&!row.nativeConfig)} onLongPress={()=>void openRowEditor(i)} onPress={()=>void openRowEditor(i)} style={[styles.librarySquareCard,!singleColumnLibrary&&styles.librarySquareAspect,{backgroundColor:cardSurface,borderColor:cardBorder,borderRadius:palette.surfaceRadius}]}>
                            {details}
                          </Pressable>}
                        {probeFeedback?.entry === i && <Text style={styles.error} accessibilityLiveRegion="polite">{probeFeedback.text}</Text>}
                      </View>;
                    })}
                    {!singleColumnLibrary && layoutRow.items.length === 1 && <View style={styles.libraryGridSpacer} />}
                  </View>;
                })}
                </View>
                {libraryEntries.length > visibleRows && <Action secondary label={tr("نمایش کانفیگ‌های بیشتر")} onPress={() => setVisibleRows(visibleRows + 35)} />}
                <Action secondary danger label={tr("پاک کردن فهرست")} disabled={loadingSub || pending || testing} onPress={() => {setRows([]); setSelectedNative(null); setSwipeRow(null); setActiveSaved(null); setRefetchUrl(''); setDelays({}); setBulkResultsCurrent(false); setSelected(null); setVisibleRows(35); setProfile(''); setError(''); setProbeFeedback(null); void keepSelection(null,null);}} />
              </>}

      </>}
      {!checking && screen === 'setup' && <>
        <Text style={styles.note}>{message(protocolHint[engine])}</Text>
        {engine!=='xray'&&refetchUrl&&mmdRowsFor(engine).length>0&&
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.cardTitle}>{tx('کانفیگ‌های این پروتکل از ساب','Subscription profiles for this protocol')}</Text>
            {mmdRowsFor(engine).map((row,i)=>{
              const target=mmdEngine(row)!;
              return <View key={row.kind+':'+i} style={styles.rowGroup}>
                <Text style={styles.libraryName}>{subscriptionProtocolLabel(row.kind)}</Text>
                <Text style={[styles.note,{writingDirection:'auto'}]}>{profileSubtitle(row)}</Text>
                {row.nativeConfig&&cap[target]?
                  <Action secondary label={tx('اتصال','Connect')} disabled={inFlight||liveConnection} onPress={()=>void connectMmd(row)} />:
                  <Text style={styles.note}>{tx('این پروفایل در این دستگاه قابل اتصال نیست.','This profile is not connectable on this device.')}</Text>}
              </View>;
            })}
          </View>}
        {engine === 'wireguard' && <WireGuardClientPanel language={language} palette={palette} available={cap.wireguard}
          busy={pending || loadingSub || testing || savedBusy || qrBusy || probeBulk.running}
          phase={recentlySubmitted.current && states.wireguard === 'unknown' ? 'connecting' : states.wireguard} onConnect={(config,id)=>connect(config,undefined,undefined,false,id)} onDisconnect={disconnect} />}
        {isExtraEngine(engine) && cap[engine] && !activeEngine && !recentlySubmitted.current &&
          <ExtraVpnPanel language={language} key={engine==='openvpn'&&mmdOpenVpnDraft?'openvpn-mmd-'+mmdOpenVpnDraft.tryId:engine} id={engine} initialOpenVpn={engine==='openvpn'?mmdOpenVpnDraft:null} palette={palette} busy={pending} onSavedChanged={()=>void refreshSavedOvpn()} onConnect={args=>connect(undefined,args)} />}
        {cap[engine] && engine !== 'wireguard' && !isExtraEngine(engine) && !liveConnection && <>
          {engine === 'xray' ? <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{tr("روش وارد کردن")}</Text>
            {nativeQr && <View style={styles.engines}>
              <Pressable accessibilityRole="button" disabled={qrBusy || pending || loadingSub || testing || probeBulk.running || savedBusy || !!draft} onPress={() => void scanQr()} style={styles.engine}><ControlLabel style={styles.engineLabel}>{qrBusy ? tr("در حال آماده‌سازی…") : tr("اسکن QR")}</ControlLabel></Pressable>
              {nativeQr.scanImage && <Pressable accessibilityRole="button" disabled={qrBusy || pending || loadingSub || testing || probeBulk.running || savedBusy || !!draft} onPress={() => void scanQr(true)} style={styles.engine}><ControlLabel style={styles.engineLabel}>{tr("QR از تصویر")}</ControlLabel></Pressable>}
            </View>}
            {!!qrNotice && <Text accessibilityLiveRegion="polite" style={qrNotice.error ? styles.error : styles.note}>{qrNotice.text}</Text>}
            <View style={styles.engines}>
              <Pressable accessibilityRole="tab" accessibilityState={{selected: source === 'subscription'}} disabled={loadingSub || pending || testing} onPress={() => { if (source === 'subscription') return; setSource('subscription'); setActiveSaved(null); setProfile(''); setSelectedNative(null); setError(''); setProbeFeedback(null); }} style={[styles.engine, source === 'subscription' && styles.selected]}><ControlLabel style={styles.engineLabel}>{tr("لینک ساب")}</ControlLabel></Pressable>
              <Pressable accessibilityRole="tab" accessibilityState={{selected: source === 'single'}} disabled={loadingSub || pending || testing} onPress={() => { if (source === 'single') return; setSource('single'); setActiveSaved(null); setProfile(''); setSelectedNative(null); setError(''); setProbeFeedback(null); }} style={[styles.engine, source === 'single' && styles.selected]}><ControlLabel style={styles.engineLabel}>{tr("کانفیگ تکی")}</ControlLabel></Pressable>
            </View>
            {source === 'single' ? <>
              <Text style={styles.note}>{tr("لینک‌های VLESS، VMess، Trojan، Shadowsocks، SOCKS و Hysteria2. TLS نامعتبر پذیرفته نمی‌شود.")}</Text>
              <Input label={tr("لینک کانفیگ Xray")} value={profile} change={text => {setProfile(text); setProbeDelay(null); setProbeFeedback(null);}} secret max={32768} ltr />
              {/^naive\+https:\/\//i.test(profile.trim())&&<Text style={styles.note}>{tx('NaiveProxy HTTPS فقط TCP است؛ DNS از تونل عبور می‌کند و بقیه UDP مسدود است.','NaiveProxy HTTPS is TCP-only; DNS through the tunnel; other UDP blocked.')}</Text>}
              {/^naive\+quic:\/\//i.test(profile.trim())&&<Text style={styles.note}>{tx('نسخهٔ QUIC در این بیلد پشتیبانی نمی‌شود.','The QUIC variant is not supported in this build.')}</Text>}
              <Action label={pending ? tr("در حال شروع…") : tr("اتصال")} disabled={pending || testing || qrBusy || savedBusy || !profile.trim()} onPress={() => void connect()} />
              {nativeQr && <Action secondary disabled={pending || qrBusy || testing || !profile.trim()} label={tr("خروجی QR کانفیگ")} onPress={() => showQr('profile',profile)} />}
              <Action secondary disabled={pending || testing || savedBusy || !profile.trim()} label={tr("ذخیرهٔ کانفیگ")} onPress={() => {go('library'); setSavedOpen(true); setDraft({id:null,kind:'profile',label:tr("کانفیگ Xray"),value:profile.trim()}); void loadSaved();}} />
              <Action secondary disabled={testing || pending || !profile.trim()} label={testing ? tr("در حال تست…") : tr("تست تأخیر")} onPress={() => void testProfile()} />
              {probeFeedback && probeFeedback.entry === undefined && <Text style={styles.error} accessibilityLiveRegion="polite">{probeFeedback.text}</Text>}
              {probeDelay !== null && (() => {
                const probeColors = getLatencyColors(palette, latencyToneForMs(probeDelay));
                return <View style={[styles.probeResultBadge,{backgroundColor:probeColors.bg,borderColor:probeColors.border}]}>
                  <Text style={[styles.libraryPillText,{color:getLatencyValueColor(palette,latencyToneForMs(probeDelay)),writingDirection:rtl?'rtl':'ltr'}]}>{tr("تأخیر: ")}{probeDelay.toLocaleString(locale)}{tr(" میلی‌ثانیه")}</Text>
                </View>;
              })()}
            </> : <>
              <Text style={styles.note}>{tr("پس از دریافت، ساب روی همین دستگاه رمزگذاری می‌شود و در ذخیره‌شده‌ها می‌ماند.")}</Text>
              <Input label={tr("آدرس HTTP/HTTPS ساب")} value={profile} change={setProfile} secret max={8192} ltr submit={() => void importSubscription()} />
              <Action disabled={loadingSub || pending || !profile.trim()} label={loadingSub ? tr("در حال دریافت کانفیگ‌ها…") : tr("دریافت کانفیگ‌ها")} onPress={() => void importSubscription()} />
              {nativeQr && <Action secondary disabled={pending || qrBusy || loadingSub || testing || !(profile.trim() || refetchUrl)} label={tr("خروجی QR ساب")} onPress={() => showQr('subscription',profile.trim() || refetchUrl)} />}
            </>}

            </View>
          </> : null}
          {engine === 'anyconnect' ? <>
            <Text style={styles.note}>{tr("بعد از اتصال موفق، اطلاعات ورود AnyConnect فقط روی همین گوشی رمزگذاری و ذخیره می‌شن.")}</Text>
            <Input label={tr("آدرس HTTPS سرور AnyConnect")} value={ocServer} change={v => {setOcServer(v); setOcSecret(''); setError('');}} editable={!pending} ltr />
            <Input label={tr("نام کاربری")} value={ocUsername} change={v => {setOcUsername(v); setOcSecret(''); setError('');}} max={256} editable={!pending} />
            <Input label={canUseSavedOc ? tr("گذرواژهٔ جدید (اختیاری)") : tr("گذرواژه")} value={ocSecret} change={v => {setOcSecret(v); setError('');}} secret editable={!pending} />
            {canUseSavedOc && !ocSecret && <Text style={styles.note}>{tr("گذرواژهٔ ذخیره‌شده برای همین سرور استفاده می‌شه.")}</Text>}
            {!!ocRemembered && <>
              <Action secondary label={tr("ویرایش اتصال AnyConnect")} onPress={() => { Keyboard.dismiss(); setOcEditOpen(true); }} disabled={pending} />
              <Action secondary label={tr("پاک کردن اطلاعات ذخیره‌شدهٔ AnyConnect")} onPress={forgetAnyConnect} disabled={pending} />
            </>}
          </> : engine === 'ikev2' ? <>
            <Text style={styles.note}>{tr("اتصال با نام کاربری و گذرواژه و گواهی معتبر. اندروید پروفایل موقت سیستم می‌سازد و پس از قطع از همین صفحه حذفش می‌کنیم.")}</Text>
            <Input label={tr("نام میزبان سرور")} value={server} change={setServer} ltr />
            <Input label={tr("شناسهٔ IKE (اختیاری)")} value={identity} change={setIdentity} />
            <Input label={tr("نام کاربری")} value={username} change={setUsername} />
            <Input label={tr("گذرواژه")} value={secret} change={setSecret} secret />
          </> : null}
          {engine !== 'xray' && <Action disabled={pending || testing} label={pending ? tr("در حال شروع…") : tr("اتصال")} onPress={() => void connect()} />}
        </>}

        {pending && (engine === 'anyconnect' || isExtraEngine(engine)) && !activeEngine &&
          <Action secondary label={tr("لغو اتصال")} onPress={() => { void native[engine]?.disconnect().catch(() => undefined); }} />}
      </>}
    </ScrollView>
    </KeyboardAvoidingView>
    {qrOutput && <XrayQrPreview language={language} data={qrOutput} onClose={() => setQrOutput(null)} layoutTheme={layoutTheme} colorScheme={colorScheme} />}
    {configEdit&&<Modal visible animationType={reduce?'none':'slide'} onRequestClose={()=>{if(!savedBusy){setConfigEdit(null);setConfigEditError('');}}} transparent={false}>
      <SafeAreaView style={[styles.safe,{backgroundColor:Platform.OS==='android'?palette.hero:palette.page}]} edges={['top']}>
        <SafeAreaView style={styles.safe} edges={['left','right','bottom']}>
          <StatusBar style={Platform.OS==='android'||palette.isDark?'light':'dark'} />
          <View style={[styles.screenHeading,styles.modalHeader]}>
            <Text accessibilityRole="header" style={[styles.title,styles.fill]}>{tx('ویرایش کانفیگ','Edit configuration')}</Text>
            <HeaderControl label={tr("بازگشت")} icon="back" rtl={rtl} palette={palette} disabled={savedBusy} onPress={()=>{setConfigEdit(null);setConfigEditError('');}}/>
          </View>
          <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS==='ios'?'padding':'height'}>
            <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
              <View style={styles.card}>
                <Text style={styles.note}>{configEdit.type==='subscription'
                  ?configEdit.dnsDraft?tx('رزولور انتخابی حتی بعد از رفرش ساب حفظ می‌شود. سایر تغییرات محلی به اصل برمی‌گردند.','Your resolver choice persists after subscription refresh. Other local changes reset to the original.'):tx('تغییرات فقط محلی هستند و با رفرش ساب به نسخهٔ اصلی برمی‌گردند.','Changes are local and reset to the original on subscription refresh.')
                  :tx('تغییرات کانفیگ تکی روی دستگاه ذخیره می‌شوند.','Changes to the standalone profile are saved on this device.')}</Text>
                <Input label={tx('نام کانفیگ','Profile name')} value={configEdit.label} change={label=>setConfigEdit({...configEdit,label})} max={100} editable={!savedBusy}/>
                {configEdit.dnsDraft&&<>
                  {(()=>{try{if(JSON.parse(configEdit.value)?.transport?.encryption===1)return <View style={styles.errorCard}><Text style={styles.error}>{tx('هشدار: XOR روش قدیمی و ضعیف و بدون احراز اصالت است؛ فقط برای سازگاری با سرور استفاده می‌شود.','Warning: XOR is weak, unauthenticated legacy encryption, used only for server compatibility.')}</Text></View>;}catch{}return null;})()}
                  <Input label={tx('رزولور تونل DNS (دائمی)','DNS tunnel resolver (persistent)')}
                    placeholder={tx('IP:port، چند مورد با کاما','IP:port, comma-separated')}
                    value={configEdit.dnsDraft.text} change={text=>setConfigEdit({...configEdit,dnsDraft:{...configEdit.dnsDraft!,text,dirty:true}})}
                    max={8192} multi ltr editable={!savedBusy}/>
                  <Text style={styles.note}>{tx('خالی یعنی رزولور پیش‌فرض پروفایل؛ اگر ندارد DNS شبکه. IPv4 و IPv6 با پورت دلخواه؛ DNSTT و VayDNS از DoH و DoT سازگار هم پشتیبانی می‌کنند.','Empty restores profile resolvers, or network DNS if absent. IPv4 and IPv6 with a custom port; DNSTT and VayDNS also support compatible DoH and DoT.')}</Text>
                  {['cottendns','masterdns','stormdns','soar'].includes(configEdit.dnsDraft.kind)&&<>
                    <Text style={styles.fieldLabel}>{tx('روش اتصال به رزولور','Resolver transport')}</Text>
                    <View accessibilityRole="radiogroup" style={styles.engines}>{(['masterdns','stormdns'].includes(configEdit.dnsDraft!.kind)?(['udp','tcp'] as const):(['auto','udp','tcp'] as const)).map(method=>{
                      const chosen=configEdit.dnsDraft?.transport===method;
                      return <Pressable key={method} accessibilityRole="radio" accessibilityState={{checked:chosen,disabled:savedBusy}}
                        style={({pressed})=>[styles.engine,chosen&&styles.selected,pressed&&!savedBusy&&styles.pressed]}
                        disabled={savedBusy} onPress={()=>setConfigEdit({...configEdit,dnsDraft:{...configEdit.dnsDraft!,transport:method,transportDirty:true}})}>
                        <ControlLabel style={[styles.engineLabel,chosen&&{color:palette.accent}]}>{method.toUpperCase()}</ControlLabel>
                      </Pressable>;
                    })}</View>
                  </>}
                </>}
                {!configEdit.fullMode&&!(configEdit.type==='subscription'&&configEdit.args)&&
                  /^(?:ava-outbound:|vless:\/\/|vmess:\/\/|trojan:\/\/|ss:\/\/|socks5?:\/\/|masque:\/\/|hy2:\/\/|hysteria2:\/\/)/i.test(configEdit.original)&&
                  <Action secondary label={tx('ویرایش JSON کامل Xray','Edit full Xray JSON')} disabled={savedBusy} onPress={()=>void openFullConfig()}/>}
                {configEdit.fullMode&&<Text style={styles.note}>{tx(
                  'تنظیمات DNS، مسیرها، خروجی‌ها و ورودی‌های محلی در این JSON اعمال می‌شوند. TUN آواروت، آمار و لاگ امن محافظت می‌شوند؛ ورودی‌های محلی فقط روی 127.0.0.1 مجازند.',
                  'DNS, routing, outbounds and local inbounds in this JSON are applied. AvaRoute TUN, traffic stats and safe logging are protected; local inbounds must listen on 127.0.0.1.')}</Text>}
                {configEdit.type==='subscription'&&configEdit.args ? configEdit.args.map((value,i)=>{
                  const labels:Record<string,string[]>={SSH:['Server','Port','Username','Password'],OpenConnect:['Server URL','Username','Password'],SSTP:['Server URL','Username','Password'],'SoftEther (SSTP)':['Server URL','Username','Password'],IKEv2:['Server','Identity','Username','Password'],'L2TP/IPsec':['Server','Username','Password','Pre-shared key'],WireGuard:['WireGuard configuration'],AmneziaWG:['AmneziaWG configuration'],'OpenVPN TCP':['OpenVPN configuration','Username','Password'],'OpenVPN UDP':['OpenVPN configuration','Username','Password'],SmartDNS:['DNS resolver'],MTProto:['Telegram proxy link']};
                  const key=labels[configEdit.row.kind]?.[i]??'Configuration';
                  const names:Record<string,string>={'Server':'سرور','Port':'پورت','Username':'نام کاربری','Password':'گذرواژه','Server URL':'آدرس سرور','Identity':'شناسه','Pre-shared key':'کلید مشترک','WireGuard configuration':'کانفیگ WireGuard','AmneziaWG configuration':'کانفیگ AmneziaWG','OpenVPN configuration':'کانفیگ OpenVPN','DNS resolver':'رزولور DNS','Telegram proxy link':'لینک پروکسی تلگرام','Configuration':'کانفیگ'};
                  const multi=key.endsWith('configuration');
                  return <Input key={i} label={tx(names[key]??key,key)} value={value} change={next=>setConfigEdit({...configEdit,args:configEdit.args!.map((old,j)=>j===i?next:old)})}
                    max={multi?262144:8192} multi={multi} secret={key==='Password'||key==='Pre-shared key'} numeric={key==='Port'} ltr editable={!savedBusy}/>;
                }):<>
                  {(()=>{const uri=configEdit.fullMode?null:editableUri(configEdit.value);if(!uri)return null;
                    return <><Input label={tx('آدرس سرور','Server address')} value={uri.host} change={host=>setConfigEdit({...configEdit,value:updateEditableUri(uri,{host})})} max={253} ltr editable={!savedBusy}/>
                      <Input label={tx('پورت','Port')} value={uri.port} change={port=>setConfigEdit({...configEdit,value:updateEditableUri(uri,{port})})} max={5} numeric ltr editable={!savedBusy}/></>;
                  })()}
                  <Input label={configEdit.fullMode?tx('محتوای JSON','Content JSON'):tx('لینک یا محتوای کامل کانفیگ','Full profile link or configuration')} height={configEdit.fullMode?480:undefined} value={configEdit.value} change={value=>setConfigEdit({...configEdit,value})} max={131072} multi ltr editable={!savedBusy}/>
                </>}
                {!!configEditError&&<View style={styles.errorCard}><Text style={styles.error} accessibilityLiveRegion="polite">{configEditError}</Text></View>}
                <Action label={savedBusy?tx('در حال ذخیره…','Saving…'):tr('ذخیره')} disabled={savedBusy||!configEdit.label.trim()} onPress={()=>void saveConfigEdit()}/>
                <Action secondary label={tr('انصراف')} disabled={savedBusy} onPress={()=>{setConfigEdit(null);setConfigEditError('');}}/>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaView>
    </Modal>}
    {ocEditOpen && <AnyConnectEditor language={language} visible={ocEditOpen} onClose={() => setOcEditOpen(false)} layoutTheme={layoutTheme} colorScheme={colorScheme}
      onSaved={saved => {setOcRemembered(saved); setOcServer(saved.server); setOcUsername(saved.username); setOcSecret(''); setOcNotice(tr("اتصال ذخیره‌شده به‌روزرسانی شد."));setError('');}} />}
    <SharedSettings debugPanel={<AvaDebugPanel debug={debug} language={language} layoutTheme={layoutTheme} colorScheme={colorScheme} active={visible && settingsOpen && settingsSection === 'debug'} />} appTraffic={<><XrayAppTrafficPanel language={language} layoutTheme={layoutTheme} colorScheme={colorScheme} /><LocalProxySettings language={language} layoutTheme={layoutTheme} colorScheme={colorScheme} active={visible && settingsOpen && settingsSection === 'apps'} /></>} visible={visible && settingsOpen} initialSection={settingsFromUpdate?'connection':undefined} onSectionChange={setSettingsSection} onClose={() => {setSettingsOpen(false);setSettingsFromUpdate(false);}} layoutTheme={layoutTheme} colorScheme={colorScheme} onSelectTheme={onSelectTheme} language={language} onSelectLanguage={onSelectLanguage}
      appearanceExtras={<><View style={styles.mapSettingDivider}>
        <View style={styles.fill}>
          <Text style={styles.settingTitle}>{tx('نقشهٔ پس‌زمینه','Map background')}</Text>
          <Text style={[styles.small,styles.subscriptionCopy]}>{tx('نقشهٔ نقطه‌ای پشت کل صفحه','Full-screen dotted map')}</Text>
        </View>
        <Switch testID="ava-home-map-toggle" accessibilityLabel={tx('نقشهٔ پس‌زمینه','Map background')}
          value={mapBackground} onValueChange={changeMapBackground} trackColor={{false:palette.line,true:palette.accentSoft}} thumbColor={mapBackground?palette.accent:palette.muted}/>
      </View>
      </>}>
      <View style={styles.settingCard}>
        <View style={styles.mapSetting}>
          <View style={styles.fill}>
            <Text style={styles.settingTitle}>{tx('موقعیت خروجی VPN','VPN exit location')}</Text>
            <Text style={[styles.small,styles.subscriptionCopy]}>{tx('فقط از داخل VPN فعال یک درخواست به Cloudflare می‌رود. موقعیت تقریبی با DB-IP روی گوشی محاسبه می‌شود.','One request goes through the active VPN to Cloudflare. DB-IP determines the approximate location on-device.')}</Text>
          </View>
          <Switch testID="ava-vpn-exit-location-toggle" accessibilityLabel={tx('موقعیت خروجی VPN','VPN exit location')}
            value={exitLocation} onValueChange={changeExitLocation} trackColor={{false:palette.line,true:palette.accentSoft}} thumbColor={exitLocation?palette.accent:palette.muted}/>
        </View>
      </View>
      {gps.available && <View style={styles.settingCard}>
        <View style={styles.mapSetting}>
          <View style={styles.fill}>
            <Text style={styles.settingTitle}>{tx('هماهنگی GPS با خروجی VPN','Sync GPS with VPN exit')}</Text>
            <Text style={[styles.small,styles.subscriptionCopy]}>{tx('برای دریافت مختصات تقریبی، IP خروجی VPN به GeoJS می‌رسد. تا زمان قطع اتصال، برنامه‌های گوشی ممکن است این موقعیت آزمایشی را ببینند.','GeoJS sees your VPN exit IP to estimate coordinates. Apps may see this mock GPS location until you disconnect.')}</Text>
          </View>
          <Switch testID="ava-exit-gps-toggle" accessibilityLabel={tx('هماهنگی GPS با خروجی VPN','Sync GPS with VPN exit')}
            value={gps.enabled} onValueChange={gps.change} trackColor={{false:palette.line,true:palette.accentSoft}} thumbColor={gps.enabled?palette.accent:palette.muted}/>
        </View>
        {gps.enabled && <Text accessibilityLiveRegion="polite" style={[styles.small,styles.subscriptionCopy,{color:palette.ink}]}>{gps.message}</Text>}
        {gps.enabled && gps.setup && <Pressable accessibilityRole="button" style={{paddingVertical:12}}
          onPress={async()=>{if(!await gps.open()) Alert.alert(tx('تنظیمات اندروید را دستی باز کنید.','Open Android settings manually.'));}}>
          <Text style={[styles.settingTitle,{color:palette.accent}]}>{tx('باز کردن تنظیمات اندروید','Open Android settings')}</Text>
        </Pressable>}
        {gps.enabled && gps.accuracy && gps.accuracy !== 'unsupported' && <View style={{marginTop:8}}>
          <Text accessibilityLiveRegion="polite" style={[styles.small,styles.subscriptionCopy,{color:gps.accuracy==='off'?palette.success:palette.ink}]}>{gps.accuracyMessage}</Text>
          <Pressable testID="ava-gps-location-accuracy" accessibilityRole="button" onPress={gps.openAccuracy} style={{paddingVertical:12}}>
            <Text style={[styles.settingTitle,{color:palette.accent}]}>{tx('تنظیمات دقت مکان Google','Google Location Accuracy settings')}</Text>
          </Pressable>
        </View>}
        {gps.saveError && <Text style={[styles.small,{color:palette.danger}]}>{tx('ذخیره یا خواندن تنظیمات GPS ناموفق بود.','Could not save or load GPS preferences.')}</Text>}
      </View>}
      <ExitTimeZoneCard sync={zoneSync} p={palette} fa={language==='fa'} rtl={isRtlLanguage(language)} />
      <KillSwitchSettings p={palette} language={language} active={visible && settingsOpen && settingsSection === 'connection'} />
        <AndroidVpnSetup language={language} theme={layoutTheme} colorScheme={colorScheme} compact />
        <XraySettingsPanel language={language} layoutTheme={layoutTheme} colorScheme={colorScheme} />
        <AvaAppUpdateSettings updater={updates} palette={palette} language={language} />
    </SharedSettings>
    {visible&&startupVisible&&<View testID="ava-startup-cover" style={[styles.startupCover,{backgroundColor:palette.homeVisual.dashboardBg}]}
      accessibilityViewIsModal accessibilityLabel={tx('در حال بارگذاری…','Loading…')} accessibilityRole="progressbar">
      <AvaStartupMotion palette={palette}/>
    </View>}
  </SafeAreaView></VpnStyles.Provider>;
}

function Input({label, placeholder, value, change, multi = false, secret = false, max, submit, editable = true, ltr=false, numeric=false, height, clearLabel, onClear}: {label: string; placeholder?: string; value: string; change: (s: string) => void; multi?: boolean; secret?: boolean; max?: number; submit?: () => void; editable?: boolean; ltr?: boolean; numeric?: boolean; height?:number; clearLabel?: string; onClear?: () => void}) {
  const styles = React.useContext(VpnStyles);
  const [focused, setFocused] = useState(false);
  return <View style={[styles.field,height?{flexShrink:0}:undefined]}>
    <View style={styles.fieldHeader}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {!!clearLabel&&!!onClear&&<Pressable accessibilityRole="button" accessibilityLabel={clearLabel} onPress={onClear}
        hitSlop={8} style={({pressed})=>[styles.clearButton,pressed&&styles.pressed]}>
        <Text style={styles.clearButtonText}>{clearLabel}</Text>
      </Pressable>}
    </View>
    <TextInput testID={height?"ava-full-json-editor":undefined} accessibilityLabel={label} placeholder={placeholder} placeholderTextColor={styles.placeholder.color}
      editable={editable} autoCapitalize="none" autoCorrect={false} importantForAutofill="no" textContentType="none"
      keyboardType={numeric ? 'number-pad' : 'default'}
      spellCheck={false} secureTextEntry={secret} multiline={multi} returnKeyType={submit ? 'go' : undefined}
      onSubmitEditing={submit} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
      value={value} onChangeText={value=>change(numeric?value.replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>='۰'?0x06f0:0x0660))):value)} maxLength={max ?? (multi ? 65536 : 1024)}
      style={[styles.input, focused && styles.inputFocused, multi && !height && styles.multiline, height?{height,minHeight:height,maxHeight:height,flexShrink:0,textAlignVertical:"top"}:undefined, ltr && {textAlign:"left",writingDirection:"ltr",fontFamily:'monospace'}]} />
  </View>;
}

function makeStyles(theme: LayoutTheme, colorScheme?: ColorScheme, rtl=true, translucentBackdrop=true) {
const p = getLayoutTokens(theme, colorScheme);
const glassActive = Boolean(p.isGlass && p.glass && translucentBackdrop);
const navBg = glassActive ? p.glass!.nav : p.nav;
const navBorder = glassActive ? p.glass!.border : p.line;
const cardBg = glassActive ? p.glass!.card : p.panel;
const cardBorder = glassActive ? p.glass!.border : p.line;
const controlBg = glassActive ? p.glass!.cardAlt : p.panelAlt;
return StyleSheet.create({
  toolbar: {minHeight: 60, paddingHorizontal:16, borderBottomWidth:StyleSheet.hairlineWidth, borderColor:navBorder, backgroundColor:navBg, direction:'ltr', flexDirection:rtl?'row-reverse':'row'},
  screenHeading:{flexDirection:rtl?'row-reverse':'row',direction:'ltr',gap:12,alignItems:'flex-start'},
  modalHeader:{paddingHorizontal:16,paddingVertical:12,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:navBorder,backgroundColor:navBg,alignItems:'center'},
  dashboardSafe:{backgroundColor:p.homeVisual.dashboardBg},
  startupCover:{...StyleSheet.absoluteFillObject,zIndex:1000,elevation:20,alignItems:'center',justifyContent:'center'},
  dashboardScroll:{paddingHorizontal:0,paddingVertical:0,gap:0},
  dashboardTools:{width:'100%',maxWidth:540,alignSelf:'center',paddingHorizontal:20,paddingBottom:24,gap:10},
  dashboardToolsNarrow:{paddingHorizontal:16},
  homePage:{width:'100%',maxWidth:640,alignSelf:'center'},
  settingCard:{backgroundColor:p.panel,borderColor:p.line,borderWidth:1,borderRadius:p.surfaceRadius,padding:16},
  mapSetting:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',gap:12,paddingVertical:4},
  mapSettingDivider:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',gap:12,paddingTop:12,marginTop:4,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:p.line},
  settingTitle:{color:p.ink,fontSize:15,fontWeight:'600',lineHeight:22,textAlign:rtl?'right':'left',writingDirection:rtl?'rtl':'ltr'},
  sectionHeading:{color:p.ink,fontSize:16,lineHeight:24,fontWeight:'600',textAlign:rtl?'right':'left',writingDirection:rtl?'rtl':'ltr',marginTop:4},
  detectBadge:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',gap:8,paddingHorizontal:12,paddingVertical:8,borderRadius:p.controlRadius,borderWidth:1},
  detectValid:{backgroundColor:p.accentSoft,borderColor:p.accent},
  detectInvalid:{backgroundColor:p.dangerSoft,borderColor:p.danger},
  detectText:{flex:1,fontSize:13,lineHeight:20,fontWeight:'600',textAlign:rtl?'right':'left',writingDirection:rtl?'rtl':'ltr'},
  detectValidText:{color:p.accent},
  loadingState:{paddingVertical:20,alignItems:'center',justifyContent:'center'},
  emptyState:{alignItems:'center',justifyContent:'center',paddingVertical:24,paddingHorizontal:16,gap:8},
  emptyTitle:{color:p.ink,fontSize:15,lineHeight:22,fontWeight:'600',textAlign:'center'},
  emptyNote:{color:p.muted,fontSize:13,lineHeight:20,textAlign:'center'},
  selectedSubRow:{borderColor:p.accent,borderWidth:1.5,backgroundColor:glassActive?p.glass!.cardActive:p.accentSoft},
  subscriptionInfo:{gap:4,marginBottom:8},
  subscriptionHeaderRow:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',justifyContent:'space-between',gap:8},
  subscriptionName:{color:p.ink,fontSize:15.5,lineHeight:22,fontWeight:'600',flex:1,minWidth:0},
  selectedPill:{backgroundColor:p.accentSoft,borderColor:p.accent,borderWidth:1,borderRadius:8,paddingHorizontal:8,paddingVertical:2,flexShrink:0},
  selectedPillText:{color:p.accent,fontSize:11.5,lineHeight:16,fontWeight:'600'},
  subscriptionCopy:{textAlign:rtl?'right':'left',writingDirection:rtl?'rtl':'ltr'},
  subscriptionButtons:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',flexWrap:'wrap',gap:8},
  subscriptionUtilities:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',flexWrap:'wrap',gap:8,marginTop:4,paddingTop:8,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:cardBorder},
  subscriptionButton:{flexBasis:'48%',flexGrow:1,flexShrink:0,minHeight:44,paddingVertical:6},
  subscriptionUtility:{flexBasis:'30%',flexGrow:1,flexShrink:0,minHeight:44,paddingVertical:6,backgroundColor:controlBg},
  subscriptionPrimary:{backgroundColor:p.accent,borderColor:p.accent},
  subscriptionPrimaryText:{color:p.actionInk,fontWeight:'600'},
  subscriptionButtonStacked:{flexBasis:'auto',alignSelf:'stretch'},
  subscriptionButtonLabel:{flexShrink:1},
  subscriptionAction:{backgroundColor:p.accentSoft,borderColor:p.accent,borderWidth:1.5},
  brandLockup:{flex:1,minWidth:0,flexDirection:rtl?'row-reverse':'row',alignItems:'center',gap:10},
  brandMark:{width:32,height:32,borderRadius:9},
  toolbarActions:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',gap:8},
  toolbarIcon:{width:44,minHeight:44,borderRadius:p.controlRadius,borderWidth:1,borderColor:cardBorder,backgroundColor:controlBg,alignItems:'center',justifyContent:'center'},
  homeLinks:{gap:12},
  libraryActions:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',gap:8},
  libraryStack:{flexDirection:'column'},
  libraryControl:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',gap:8,flexGrow:1,flexShrink:1,flexBasis:0,minWidth:0,minHeight:44,
    alignItems:'center',justifyContent:'center',paddingHorizontal:12,paddingVertical:6,backgroundColor:controlBg,borderWidth:1,borderColor:cardBorder,borderRadius:p.controlRadius},
  libraryControlActive:{backgroundColor:p.accentSoft,borderColor:p.accent,borderWidth:1.5},
  libraryControlLabel:{color:p.ink,fontSize:13,fontWeight:'600',textAlign:'center',flexShrink:1},
  libraryControlActiveLabel:{color:p.accent,fontWeight:'600'},
  libraryGlyph:{color:p.accent},
  libraryPressed:{opacity:.74},
  librarySummary:{padding:16,gap:12},
  bulkProgressTrack:{height:4,borderRadius:2,backgroundColor:p.field,overflow:'hidden',alignItems:rtl?'flex-end':'flex-start'},
  bulkProgressFill:{height:'100%',borderRadius:2,backgroundColor:p.accent},
  libraryGrid:{gap:12},
  libraryGridRow:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',gap:12,alignItems:'stretch'},
  libraryGridCell:{flex:1,minWidth:0},
  libraryGridSpacer:{flex:1},
  libraryInfoBanner:{backgroundColor:controlBg,borderColor:cardBorder,borderWidth:1,borderRadius:p.surfaceRadius,paddingHorizontal:16,paddingVertical:12,gap:4},
  libraryHeading:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',gap:8,alignItems:'center'},
  libraryHeadingTitle:{flex:1,minWidth:0,fontSize:17},
  libraryCounter:{backgroundColor:p.accentSoft,borderColor:cardBorder,borderWidth:1,borderRadius:8,paddingHorizontal:8,paddingVertical:4,alignItems:'center',justifyContent:'center'},
  libraryCounterLabel:{color:p.accent,fontWeight:'600',fontSize:12,includeFontPadding:false,fontVariant:['tabular-nums']},
  libraryHint:{color:p.muted,fontSize:12.5,lineHeight:20,textAlign:rtl?'right':'left',writingDirection:rtl?'rtl':'ltr'},
  librarySort:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',gap:4,padding:4,borderWidth:1,borderColor:cardBorder,borderRadius:p.controlRadius,backgroundColor:p.field},
  librarySortOption:{flexGrow:1,flexShrink:1,flexBasis:0,minWidth:0,minHeight:44,paddingHorizontal:6,paddingVertical:4,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:'transparent',borderRadius:Math.max(4,p.controlRadius-4)},
  librarySortActive:{backgroundColor:p.accentSoft,borderColor:p.accent},
  librarySquareCard:{width:'100%',minHeight:136,borderWidth:1,overflow:'hidden',alignItems:'stretch',justifyContent:'center'},
  librarySquareAspect:{minHeight:152},
  librarySquareDetails:{flex:1,width:'100%',paddingHorizontal:12,paddingVertical:12,alignItems:'center',justifyContent:'center',gap:6},
  librarySquareAction:{alignSelf:'stretch',marginTop:4},
  librarySquareCopy:{width:'100%',alignItems:'center',justifyContent:'center',gap:2},
  librarySquareName:{color:p.ink,fontSize:15,lineHeight:21,fontWeight:'600',textAlign:'center',alignSelf:'stretch',writingDirection:'auto'},
  librarySquareSub:{color:p.muted,fontSize:12,lineHeight:17,textAlign:'center',alignSelf:'stretch',writingDirection:rtl?'rtl':'ltr'},
  librarySquarePills:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',flexWrap:'wrap',maxWidth:'100%',alignSelf:'center',justifyContent:'center',gap:6,marginTop:2},
  libraryName:{color:p.ink,fontSize:15,lineHeight:22,fontWeight:'600',textAlign:rtl?'right':'left',writingDirection:'auto'},
  libraryPillBadge:{direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',justifyContent:'center',gap:5,paddingHorizontal:8,paddingVertical:3,borderWidth:1,borderRadius:8,maxWidth:'100%'},
  libraryStatusDot:{width:6,height:6,borderRadius:3},
  libraryPillText:{fontSize:11.5,lineHeight:16,fontWeight:'600',textAlign:'center',includeFontPadding:false,fontVariant:['tabular-nums']},
  librarySelectedBadge:{borderColor:p.accent,backgroundColor:p.accentSoft},
  librarySelectedText:{color:p.accent},
  probeResultBadge:{alignSelf:rtl?'flex-end':'flex-start',paddingHorizontal:10,paddingVertical:6,borderWidth:1,borderRadius:10},

  errorCard:{padding:12,borderRadius:p.controlRadius,backgroundColor:p.dangerSoft,borderWidth:1,borderColor:p.danger},
  topRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12},
  compact: {alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 48, paddingHorizontal: 12, borderWidth: 1, borderColor: cardBorder, backgroundColor: controlBg, borderRadius: p.controlRadius},
  compactText: {color: p.ink, fontWeight: '600', fontSize: 13},
  managerButton:{minWidth:56,maxWidth:112,paddingHorizontal:12},
  managerLabel:{textAlign:'center',textAlignVertical:'center',includeFontPadding:false},
  safe: {flex: 1, backgroundColor: p.page},
  fill: {flex: 1},
  page: {flexGrow: 1, padding: 16, gap: 16},
  brand: {color: p.ink, fontWeight: '600', fontSize: 17, lineHeight: 24, flexShrink:1},
  title: {color: p.ink, fontWeight: '600', fontSize: 21, textAlign: rtl?'right':'left', writingDirection: rtl?'rtl':'ltr', lineHeight: 30},
  card: {backgroundColor: cardBg, borderColor: cardBorder, borderWidth: 1, borderRadius: p.surfaceRadius, padding: 16, gap: 12},
  cardTitle: {color: p.ink, fontWeight: '600', fontSize: 17, lineHeight: 25, textAlign: rtl?'right':'left', writingDirection: rtl?'rtl':'ltr'},
  note: {color: p.muted, fontSize: 14, lineHeight: 23, textAlign: rtl?'right':'left', writingDirection: rtl?'rtl':'ltr'},
  rowGroup: {gap: 8},
  profileDetails: {flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center', gap: 4},
  savedName: {minHeight: 44, justifyContent: 'center', gap: 4},
  subRow: {borderWidth: 1, borderColor: cardBorder, borderRadius: p.controlRadius, padding: 12, gap: 8, minHeight: 52},
  subhead: {color: p.ink, fontSize: 16, lineHeight: 24, fontWeight: '600', textAlign: rtl?'right':'left', writingDirection: rtl?'rtl':'ltr', marginTop: 8},
  action: {alignItems: 'center', justifyContent: 'center', minHeight: 48, borderRadius: p.controlRadius, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: p.accent},
  secondary: {backgroundColor: controlBg, borderColor: cardBorder, borderWidth: 1},
  dangerAction: {backgroundColor: p.dangerSoft, borderColor: p.danger, borderWidth: 1},
  actionText: {color: p.actionInk, fontWeight: '600', fontSize: 15},
  secondaryText: {color: p.ink},
  dangerActionText: {color: p.danger},
  pressed: {opacity: 0.78},
  engines: {direction: 'ltr', flexDirection: rtl?'row-reverse':'row', gap: 8},
  savedActions: {flexWrap: 'wrap', gap: 8},
  savedCompact: {flexBasis:90,flexGrow:1,flexShrink:0},
  engine: {flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderColor: cardBorder, borderWidth: 1, borderRadius: p.controlRadius, backgroundColor: controlBg},
  selected: {backgroundColor: p.accentSoft, borderColor: p.accent},
  disabled: {opacity: 0.55},
  engineLabel: {color: p.ink, fontWeight: '600', flexShrink: 1},
  small: {color: p.muted, fontSize: 12.5, lineHeight: 19},
  field: {gap: 6},
  fieldHeader: {direction:'ltr',flexDirection:rtl?'row-reverse':'row',alignItems:'center',justifyContent:'space-between',gap:8},
  fieldLabel: {color:p.muted,fontSize:13.5,lineHeight:21,textAlign:rtl?'right':'left',writingDirection:rtl?'rtl':'ltr',flex:1,minWidth:0},
  clearButton: {minHeight:32,paddingHorizontal:8,justifyContent:'center'},
  clearButtonText: {color:p.accent,fontSize:12.5,fontWeight:'600'},
  placeholder: {color: p.muted},
  input: {color: p.ink, backgroundColor: p.field, borderColor: p.line, borderWidth: 1, borderRadius: p.controlRadius, minHeight: 48, padding: 12, textAlign: 'left'},
  inputFocused: {borderColor: p.accent, borderWidth: 1.5},
  multiline: {height: 128, textAlignVertical: 'top'},
  error: {color: p.danger, textAlign: rtl?'right':'left', writingDirection: rtl?'rtl':'ltr', lineHeight: 22},
});
}
const VpnStyles = React.createContext(makeStyles('neon'));
