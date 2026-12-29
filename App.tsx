import {defaultAppLanguage, formatLocale, isAppLanguage, isRtlLanguage, type AppLanguage} from './AppLanguage';
import {adminSentence, adminUi} from './AdminTranslations';
import {AvaTypography, ControlLabel, Text as NativeText, TextInput as NativeTextInput, avaFontFamily, kurdishFontFamily} from './AvaText';
import { defaultColorScheme, defaultLayoutTheme, getLayoutTokens, resolveCardSurface, resolveStoredTheme, type ActiveLayoutPalette, type ColorScheme, type LayoutTheme } from './AvaTheme';
import HeaderControl from './HeaderControl';
import { useReduceMotion } from './AvaConnectionOrb';
import SharedSettings, { type ThemeSettingsProps } from './SharedSettings';
import { XraySettingsProvider } from './XraySettings';
import VpnWorkspace from './VpnWorkspace';
import AvaPromotion from './AvaPromotion';
import {ScreenHalo} from './VpnHomeDesign';
import AsyncStorage from '@react-native-async-storage/async-storage';
import CookieManager from '@react-native-cookies/cookies';
import Svg, { Path, SvgUri } from 'react-native-svg';
import * as Crypto from 'expo-crypto';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import {TrafficRateChart,TrafficVolumeChart} from './TrafficCharts';
import {distinctTunnelCards,tunnelCardKey} from './TunnelCards';
import {collectTraffic,distinctTrafficRows,finiteMetric,type TrafficPoint,type TrafficSeries} from './TrafficHistory';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Alert,
  Keyboard,
  Image,
  KeyboardAvoidingView,
  Modal,
  NativeModules,
  Platform,
  PermissionsAndroid,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView as InsetsSafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

const URL_KEY = 'avatun.panelUrl';
const adminDevice = NativeModules.AvaAndroidSetup as {
  rememberAdminDevice?: (base:string,key:string)=>Promise<boolean>;
  resumeAdminDevice?: (base:string)=>Promise<string|null>;
  forgetAdminDevice?: (base:string)=>Promise<boolean>;
  adminOutageMonitorStatus?: (base:string)=>Promise<{configured:boolean;running:boolean;paired:boolean}>;
  setAdminOutageMonitor?: (base:string,enabled:boolean)=>Promise<boolean>;
  takeAdminOutageTap?: ()=>Promise<boolean>;
} | undefined;
class PanelHttpError extends Error {
  constructor(public readonly status:number, message:string) { super(message); }
}

const noTraffic:readonly TrafficPoint[]=[];
type Language = AppLanguage;
type Tab = 'overview' | 'usage' | 'servers' | 'tunnels' | 'mesh' | 'forwards' | 'proxy' | 'users' | 'outages' | 'settings';
type Outage = {id:number; kind:'server'|'tunnel'; target:string; state:'up'|'down'; occurred:number};
function isOutage(value: unknown): value is Outage {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<Outage>;
  return Number.isSafeInteger(item.id) && (item.kind === 'server' || item.kind === 'tunnel') &&
    typeof item.target === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(item.target) &&
    (item.state === 'up' || item.state === 'down') && typeof item.occurred === 'number' &&
    Number.isFinite(item.occurred) && item.occurred >= 0 && item.occurred <= 253402300799;
}
type Row = Record<string, any>;
type ApiResult = Record<string, any>;

// Matches create_native_pair's accepted transport set in tunnelctl.py.
const NATIVE_TUNNEL_TYPES = ['gre', 'gretap', 'geneve', 'vxlan', 'ipip', 'sit-6to4', 'sit-isatap', 'gre-fou', 'ipip-fou', 'sit-fou', 'l2tpv3', 'ipsec-ikev2', 'ipsec-esp-udp', 'esp'] as const;
// Mirrors the carrier options exposed by the panel's Backhaul form.
const BACKHAUL_CARRIERS = ['tcp', 'tcpmux', 'xtcpmux', 'ws', 'wss', 'wsmux', 'wssmux', 'xwsmux', 'anytls'] as const;

const ThemeContext = React.createContext(getLayoutTokens('neon'));

type TextColorToken = 'ink' | 'muted' | 'success' | 'accent' | 'danger';
const textColorTokens: Record<string, TextColorToken> = {
  '#1b201d': 'ink', '#e8f7f2': 'ink', '#687b80': 'muted', '#91aaa4': 'muted', '#9bb0bd': 'muted',
  '#444b46': 'ink', '#748897': 'muted', '#738594': 'muted', '#778694': 'muted', '#65e0bb': 'success', '#51d8b2': 'accent',
  '#73e5c4': 'accent', '#75f0d0': 'accent', '#8aefd0': 'accent', '#ff9696': 'danger', '#ff9b9b': 'danger',
};

const Text = (props: React.ComponentProps<typeof NativeText>) => {
  const palette = React.useContext(ThemeContext);
  const color = StyleSheet.flatten(props.style)?.color;
  const token = typeof color === 'string' ? textColorTokens[color.toLowerCase()] : undefined;
  return <NativeText {...props} style={[props.style, token ? { color: palette[token] } : null]} />;
};

const TextInput = (props: React.ComponentProps<typeof NativeTextInput>) => {
  const palette = React.useContext(ThemeContext);
  const style = StyleSheet.flatten(props.style);
  return <NativeTextInput {...props} style={[
    props.style,
    style?.color === '#1b201d' ? { color: palette.ink } : null,
    style?.backgroundColor === '#ffffff' ? { backgroundColor: palette.field } : null,
    style?.borderColor === '#c3c9c4' ? { borderColor: palette.line } : null,
  ]} />;
};

const words = {
  fa: {
    overview: 'نمای کلی', usage: 'مصرف ترافیک', servers: 'سرورها', tunnels: 'تونل‌ها', mesh: 'نقشه Mesh', forwards: 'پورت‌فوروارد', proxy: 'خطوط پروکسی', users: 'کاربران', settings: 'تنظیمات',
    connect: 'اتصال به پنل', login: 'ورود', username: 'نام کاربری', password: 'گذرواژه', mfa: 'کد تأیید دومرحله‌ای',
    panelAddress: 'نشانی پنل', saveAddress: 'ذخیره و ادامه', invalidAddress: 'نشانی HTTPS معتبر وارد کنید.',
    addressTitle: 'اتصال به پنل', addressHint: 'نشانی پنل خود را وارد کنید تا اتصال امن برقرار شود.',
    loginHint: 'با اطلاعات حساب فعلی وارد پنل مدیریت شوید.', secureAccess: 'اتصال امن', secureHint: 'اطلاعات ورود فقط برای اتصال به پنل استفاده می‌شود.',
    controlCenter: 'مرکز کنترل تونل‌ها', networkOverview: 'نمای کلی شبکه', online: 'در حال کار', statusUnknown: 'در انتظار داده',
    dashboard: 'وضعیت پنل', serverCount: 'سرورها', tunnelCount: 'تونل‌ها', active: 'فعال', down: 'قطع', refresh: 'به‌روزرسانی',
    start: 'شروع', stop: 'توقف', restart: 'راه‌اندازی مجدد', health: 'بررسی سلامت', delete: 'حذف', confirm: 'تأیید عملیات', cancel: 'انصراف',
    addServer: 'افزودن سرور', addForward: 'افزودن فوروارد', signOut: 'خروج از حساب', loading: 'در حال بارگذاری…',
    empty: 'موردی برای نمایش نیست.', connected: 'متصل به', local: 'سرور پنل', retry: 'تلاش دوباره',
    id: 'شناسه', name: 'نام', host: 'نشانی سرور', user: 'کاربر SSH', location: 'موقعیت (iran یا abroad)', sshPassword: 'گذرواژه SSH',
    listenIp: 'IP ورودی', listenPort: 'پورت ورودی', backendPort: 'پورت مقصد', algorithm: 'الگوریتم (leastconn)', tunnelId: 'شناسه تونل', create: 'ساخت',
    adminOnly: 'این بخش برای مدیر پنل در دسترس است.', role: 'نقش', language: 'زبان',
  },
  en: {
    overview: 'Overview', usage: 'Traffic usage', servers: 'Servers', tunnels: 'Tunnels', mesh: 'Mesh', forwards: 'Forwards', proxy: 'Proxy lines', users: 'Users', settings: 'Settings',
    connect: 'Connect to panel', login: 'Sign in', username: 'Username', password: 'Password', mfa: 'Two-factor code',
    panelAddress: 'Panel address', saveAddress: 'Save and continue', invalidAddress: 'Enter a valid HTTPS address.',
    addressTitle: 'Connect to your panel', addressHint: 'Enter your panel address to establish a secure connection.',
    loginHint: 'Sign in with your existing panel account.', secureAccess: 'Secure access', secureHint: 'Your credentials are only used to connect to the panel.',
    controlCenter: 'Tunnel control center', networkOverview: 'Network overview', online: 'Operational', statusUnknown: 'Waiting for data',
    dashboard: 'Panel status', serverCount: 'Servers', tunnelCount: 'Tunnels', active: 'Active', down: 'Down', refresh: 'Refresh',
    start: 'Start', stop: 'Stop', restart: 'Restart', health: 'Health check', delete: 'Delete', confirm: 'Confirm action', cancel: 'Cancel',
    addServer: 'Add server', addForward: 'Add forward', signOut: 'Sign out', loading: 'Loading…',
    empty: 'Nothing to show yet.', connected: 'Connected to', local: 'Panel server', retry: 'Try again',
    id: 'ID', name: 'Name', host: 'Server address', user: 'SSH user', location: 'Location (iran or abroad)', sshPassword: 'SSH password',
    listenIp: 'Listen IP', listenPort: 'Listen port', backendPort: 'Backend port', algorithm: 'Algorithm (leastconn)', tunnelId: 'Tunnel ID', create: 'Create',
    adminOnly: 'This section is available to panel administrators.', role: 'Role', language: 'Language',
  },
} as const;

function cleanBase(value: string) {
  return value.trim().replace(/\/+$/, '');
}

function tunnelSummary(item: Row, serverId: string): Row {
  return {
    id: item.id,
    server_id: serverId,
    metadata: item.metadata,
    kind: item.kind,
    transport: item.transport,
    type: item.type,
    health: { state: item.health?.state || 'unknown' },
  };
}

function AppContent({onExitMode, openOutages, onOutagesOpened, layoutTheme, colorScheme = defaultColorScheme, onSelectTheme, language, onSelectLanguage}: {onExitMode: () => void; openOutages:boolean; onOutagesOpened:()=>void; language: Language; onSelectLanguage: (language: Language) => void} & ThemeSettingsProps) {
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const {width:screenWidth,fontScale}=useWindowDimensions();
  const compactMetrics = screenWidth < 350 || fontScale > 1.35;
  const [baseUrl, setBaseUrl] = useState('');
  const [addressDraft, setAddressDraft] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaChallenge, setMfaChallenge] = useState('');
  const [role, setRole] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [moreOpen, setMoreOpen] = useState(false);
  const [outages, setOutages] = useState<Outage[]>([]);
  const [outageState,setOutageState] = useState<'loading'|'ready'|'unavailable'>('loading');
  const [outageReload,setOutageReload] = useState(0);
  const [outageMonitor,setOutageMonitor] = useState<{configured:boolean;running:boolean;paired:boolean}|null>(null);
  const [outageControlBusy,setOutageControlBusy] = useState(false);
  const [outageControlError,setOutageControlError] = useState('');

  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [settingsStart, setSettingsStart] = useState<'appearance'|'language'>('appearance');
  const [servers, setServers] = useState<Row[]>([]);
  const [statuses, setStatuses] = useState<Row[]>([]);
  const [tunnels, setTunnels] = useState<Row[]>([]);
  const [forwards, setForwards] = useState<Row[]>([]);
  const [usageForwards, setUsageForwards] = useState<Row[]>([]);
  const [usageForwardErrors, setUsageForwardErrors] = useState<string[]>([]);
  const [usageServers, setUsageServers] = useState<string[] | null>(null);
  const [forwardServer, setForwardServer] = useState('local');
  const [proxyLines, setProxyLines] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [resources, setResources] = useState<Row[]>([]);
  const [trafficHistory,setTrafficHistory]=useState<{panel:string;series:TrafficSeries}>({panel:'',series:new Map()});
  const [trafficPollFailed,setTrafficPollFailed]=useState(false);
  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});
  const [mesh, setMesh] = useState<Row>({});
  const [meshMeta, setMeshMeta] = useState<Row>({});
  const [meshReady, setMeshReady] = useState(false);
  const meshCacheReadRef = useRef<Promise<ApiResult> | null>(null);
  const [meshLoading, setMeshLoading] = useState(false);
  const [meshError, setMeshError] = useState('');
  const [selectedMeshServer, setSelectedMeshServer] = useState('');
  const [selectedServerTunnels, setSelectedServerTunnels] = useState<Row[]>([]);
  const [selectedTunnelsLoading, setSelectedTunnelsLoading] = useState(false);
  const [selectedTunnelsError, setSelectedTunnelsError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [form, setForm] = useState('');
  const [tunnelStep, setTunnelStep] = useState<'type' | 'details'>('type');
  const [readyUsers, setReadyUsers] = useState(false);
  const [forwardLoadedFor, setForwardLoadedFor] = useState<string | null>(null);
  const [forwardFailure, setForwardFailure] = useState('');
  const [forwardEpoch, setForwardEpoch] = useState(0);
  const forwardScope = useRef('local');
  const loadSequence = useRef(0);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const forwardMutating = useRef(false);
  const [forwardBusy, setForwardBusy] = useState(false);
  const [usagePending, setUsagePending] = useState(true);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [tunnelTransport, setTunnelTransport] = useState('wireguard');
  const [pangoOptions, setPangoOptions] = useState<string[]>([]);
  const t = Object.fromEntries(Object.keys(words.en).map(key => { const name = key as keyof typeof words.en; return [name, adminUi(language, words.fa[name], words.en[name])]; })) as Record<keyof typeof words.en, string>;
  const palette = getLayoutTokens(layoutTheme, colorScheme);
  const leavingSession = useRef(false);
  const sessionEpoch = useRef(0);
  const deviceRenewal = useRef<{base:string,promise:Promise<boolean>}|null>(null);
  const renewDeviceSession = useCallback(async () => {
    if (!baseUrl || leavingSession.current || !adminDevice?.resumeAdminDevice) return false;
    const pending = deviceRenewal.current;
    if (pending?.base === baseUrl) return pending.promise;
    const epoch = sessionEpoch.current;
    const promise = (async () => {
      const sessionCookie = await adminDevice.resumeAdminDevice!(baseUrl);
      if (!sessionCookie || epoch !== sessionEpoch.current || leavingSession.current) return false;
      await CookieManager.setFromResponse(baseUrl, sessionCookie);
      return epoch === sessionEpoch.current && !leavingSession.current;
    })();
    deviceRenewal.current = {base:baseUrl,promise};
    try { return await promise; }
    finally { if (deviceRenewal.current?.promise === promise) deviceRenewal.current = null; }
  }, [baseUrl]);

  const request = useCallback(async (path: string, method = 'GET', body?: ApiResult, signal?: AbortSignal): Promise<ApiResult> => {
    if (!baseUrl) throw new Error(t.invalidAddress);
    const storedCookies = await CookieManager.get(baseUrl);
    const cookieHeader = Object.entries(storedCookies).map(([name, cookie]) => `${name}=${cookie.value}`).join('; ');
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      signal,
      headers: { 'Content-Type': 'application/json', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
      credentials: 'include',
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    const cookie = response.headers.get('set-cookie');
    if (cookie) await CookieManager.setFromResponse(baseUrl, cookie);
    if (!response.ok) throw new PanelHttpError(response.status, data.error || `HTTP ${response.status}`);
    return data;
  }, [baseUrl, t.invalidAddress]);

  useEffect(() => {
    if (tab !== 'outages' || role !== 'admin' || !baseUrl) return;
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    setOutageState('loading');
    void request('/api/v1/mobile/outages?latest=1','GET',undefined,controller.signal).then(result => {
      if (!active) return;
      const available = result.ready === true && Array.isArray(result.items);
      setOutages(available ? result.items.filter(isOutage).slice(0,50) : []);
      setOutageState(available ? 'ready' : 'unavailable');
    }).catch(() => { if (active) { setOutages([]); setOutageState('unavailable'); } })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  },[tab,role,baseUrl,request,outageReload]);

  useEffect(() => {
    if (!openOutages || role !== 'admin') return;
    setTab('outages'); setOutageReload(x => x+1); setMoreOpen(false); onOutagesOpened();
  },[openOutages,role,onOutagesOpened]);

  useEffect(() => {
    if (tab !== 'outages' || role !== 'admin' || !baseUrl || !adminDevice?.adminOutageMonitorStatus) return;
    let active = true;
    const update = () => void adminDevice.adminOutageMonitorStatus!(baseUrl)
      .then(result => { if (active) setOutageMonitor(result); }).catch(() => undefined);
    update();
    const timer=setInterval(update,2000);
    return () => {active=false; clearInterval(timer);};
  },[tab,role,baseUrl]);

  const setOutageAlerts = async (enable: boolean) => {
    if (outageControlBusy || !adminDevice?.setAdminOutageMonitor) return;
    setOutageControlBusy(true);setOutageControlError('');
    try {
      if (enable && Number(Platform.Version) >= 33) {
        const grant=await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (grant !== PermissionsAndroid.RESULTS.GRANTED) throw new Error();
      }
      await adminDevice.setAdminOutageMonitor(baseUrl,enable);
      setOutageMonitor(await adminDevice.adminOutageMonitorStatus!(baseUrl));
    } catch {setOutageControlError(adminUi(language,'پایش تغییر نکرد. دسترسی اعلان‌ها رو در تنظیمات اندروید بررسی کن.','Could not update monitoring. Check notification permissions in Android settings.'));}
    finally {setOutageControlBusy(false);}
  };
  const readMeshCache = useCallback((): Promise<ApiResult> => {
    if (meshCacheReadRef.current) return meshCacheReadRef.current;
    const pending = request('/api/v1/mesh/routed-status');
    meshCacheReadRef.current = pending;
    const clear = () => { if (meshCacheReadRef.current === pending) meshCacheReadRef.current = null; };
    pending.then(clear, clear);
    return pending;
  }, [request]);

  const loadData = useCallback(async () => {
    if (!baseUrl || leavingSession.current) return;
    const revision = ++loadSequence.current;
    setRefreshing(true);
    setError('');
    try {
      const readSession = (): Promise<ApiResult> => request('/api/v1/auth/session').catch(reason => {
        if (reason instanceof PanelHttpError && reason.status === 401) return {ok:false};
        throw reason;
      });
      let session = await readSession();
      if (revision !== loadSequence.current || leavingSession.current) return;
      if ((!session.ok || !session.role) && await renewDeviceSession()) session = await readSession();
      if (revision !== loadSequence.current || leavingSession.current) return;
      if (!session.ok || !session.role) {
        setRole('');
        return;
      }
      setUsername(session.username || '');
      setRole(session.role);
      const [serverData, statusData, tunnelData, meshData, resourceData] = await Promise.all([
        request('/api/v1/servers'), request('/api/v1/servers/status'), request('/api/v1/tunnels'),
        request('/api/v1/mesh/shared-view').catch((): ApiResult => ({})),
        request('/api/v1/servers/resources').catch((): ApiResult => ({ items: [] })),
      ]);
      if (revision !== loadSequence.current || leavingSession.current) return;
      setResources(resourceData.items || []);
      setServers(serverData.items || []);
      setStatuses(statusData.items || []);
      request('/api/v1/tunnels/pango-capabilities').then(data => {
        setPangoOptions((data.modes || []).flatMap((mode: Row) => (mode.transports || []).map((transport: string) => `pango:${mode.id}:${transport}`)));
      }).catch(() => setPangoOptions([]));
      const localTunnels = await Promise.all((tunnelData.items || []).map(async (item: Row) => {
        try { return { ...await request(`/api/v1/tunnels/${encodeURIComponent(item.id)}`), server_id: 'local' }; }
        catch { return { ...item, server_id: 'local' }; }
      }));
      const sharedSnapshot = meshData.available && meshData.snapshot?.source === 'central' ? meshData.snapshot : null;
      const endpointTunnels = distinctTunnelCards([...localTunnels, ...(statusData.items || []).flatMap((server: Row) => (server.tunnels || []).map((item: Row) => ({ ...item, server_id: item.server_id || server.id }))) ]);
      const endpointByKey = new Map(endpointTunnels.map((item: Row) => [tunnelCardKey(item), item]));
      const snapshotTunnels = Array.isArray(sharedSnapshot?.tunnels) ? sharedSnapshot.tunnels.map((item: Row) => {
        const source = endpointByKey.get(tunnelCardKey(item)) || {};
        return { ...source, ...item, type: item.type || source.type, transport: item.transport || source.transport };
      }) : null;
      setTunnels(snapshotTunnels ? distinctTunnelCards(snapshotTunnels) : endpointTunnels);
      setMesh(sharedSnapshot || {});
      if (session.role === 'admin') {
        const [proxyData, accountData] = await Promise.allSettled([
          request('/api/v1/proxy-lines?view=host-status'),
          request('/api/v1/admin/accounts', 'POST', { action: 'list' }),
        ]);
        if (revision !== loadSequence.current) return;
        const issues: Record<string, string> = {};
        for (const [key, result] of [['proxy', proxyData], ['users', accountData]] as const) {
          if (result.status === 'rejected') issues[key] = result.reason instanceof Error ? result.reason.message : String(result.reason);
        }
        if (proxyData.status === 'fulfilled' && (proxyData.value.failed || proxyData.value.service?.inventory_available === false)) {
          issues.proxy = adminUi(language, 'وضعیت سرویس یا فهرست خطوط پروکسی در دسترس نیست.', 'The proxy service status or line inventory is unavailable.');
        }
        if (proxyData.status === 'fulfilled' && !Array.isArray(proxyData.value.items) && !issues.proxy) {
          issues.proxy = adminUi(language, 'پاسخ پنل برای فهرست خطوط پروکسی معتبر نیست.', 'The panel returned an invalid proxy lines list.');
        }
        setSectionErrors(issues);
        setReadyUsers(true);
        setProxyLines(proxyData.status === 'fulfilled' ? proxyData.value.items || [] : []);
        setAccounts(accountData.status === 'fulfilled' ? accountData.value.items || [] : []);
      } else { setForwards([]); setProxyLines([]); setAccounts([]); setSectionErrors({}); }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (revision === loadSequence.current && !leavingSession.current) setError(message);
    } finally {
      if (revision === loadSequence.current) setRefreshing(false);
    }
  }, [baseUrl, request, language, renewDeviceSession]);

  const reloadForwardList = () => {
    setForwardLoadedFor(null);
    setForwardFailure('');
    setForwardEpoch(value => value + 1);
  };

  useEffect(() => {
    if (!baseUrl || role !== 'admin' || tab !== 'forwards') return;
    let active = true;
    const server = forwardServer;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    setForwardLoadedFor(null);
    setForwardFailure('');
    request(`/api/v1/forwards?view=host-status&server_id=${encodeURIComponent(server)}`, 'GET', undefined, controller.signal).then(result => {
      if (result.failed || result.service?.inventory_available === false || !Array.isArray(result.items)) {
        throw new Error(adminUi(language, 'فهرست فورواردهای این سرور در دسترس نیست.', 'Forward inventory is unavailable for this server.'));
      }
      if (!active || forwardScope.current !== server) return;
      setForwards(result.items);
      setForwardLoadedFor(server);
    }).catch(reason => {
      if (!active || forwardScope.current !== server) return;
      setForwardFailure(controller.signal.aborted
        ? (adminUi(language, 'سرور به‌موقع پاسخ نداد.', 'The server did not respond in time.'))
        : reason instanceof Error ? reason.message : String(reason));
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [baseUrl, role, tab, forwardServer, forwardEpoch, request, language]);

  useEffect(() => {
    AsyncStorage.getItem(URL_KEY).then((saved) => {
      if (!saved) return;
      setBaseUrl(saved);
      setAddressDraft(saved);
    });
  }, []);

  useEffect(() => {
    if (!baseUrl) return;
    void loadData();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void loadData(); });
    return () => { ++sessionEpoch.current; ++loadSequence.current; sub.remove(); };
  }, [baseUrl, loadData]);

  useEffect(() => {
    if (!servers.length) return;
    setUsageServers(current => current === null
      ? ['local', ...servers.map(server => String(server.id))]
      : current.filter(id => id === 'local' || servers.some(server => String(server.id) === id)));
  }, [servers]);

  useEffect(() => {
    if (!baseUrl || role !== 'admin') {
      setTrafficHistory({panel:'',series:new Map()});
      setTrafficPollFailed(false);
    }
  },[baseUrl,role]);
  useEffect(() => {
    if (!baseUrl || role !== 'admin' || tab !== 'usage') return;
    let active=true;
    let pending:AbortController|null=null;
    let deadline:ReturnType<typeof setTimeout>|null=null;
    setTrafficPollFailed(false);
    const poll=async()=>{
      if (!active||pending||AppState.currentState!=='active') return;
      const controller=new AbortController();
      pending=controller;
      deadline=setTimeout(()=>controller.abort(),8000);
      try {
        const payload=await request('/api/v1/servers/resources','GET',undefined,controller.signal);
        if (!Array.isArray(payload.items)) throw new Error('Invalid resource samples');
        if(!active||controller.signal.aborted)return;
        setResources(payload.items);
        setTrafficPollFailed(false);
        setTrafficHistory(previous=>{
          const before=previous.panel===baseUrl?previous.series:new Map();
          const next=collectTraffic(before,payload.items,Date.now());
          return next===before&&previous.panel===baseUrl?previous:{panel:baseUrl,series:next};
        });
      } catch {
        if(active)setTrafficPollFailed(true);
      } finally {
        if(deadline)clearTimeout(deadline);
        deadline=null;
        pending=null;
      }
    };
    void poll();
    const timer=setInterval(()=>void poll(),5000);
    const state=AppState.addEventListener('change',appState=>{if(appState==='active')void poll();else pending?.abort();});
    return ()=>{active=false;clearInterval(timer);if(deadline)clearTimeout(deadline);pending?.abort();state.remove();};
  },[baseUrl,role,tab,request]);

  useEffect(() => {
    if (!baseUrl || role !== 'admin' || tab !== 'usage' || usageServers === null) { setUsageForwards([]); return; }
    let active = true;
    const selected = usageServers;
    setUsagePending(true);
    setUsageForwards([]);
    setUsageForwardErrors([]);
    Promise.all(selected.map(async serverId => {
      try {
        const data = await request(`/api/v1/forwards?view=host-status&server_id=${encodeURIComponent(serverId)}`);
        if (data.failed || data.service?.inventory_available === false || !Array.isArray(data.items)) throw new Error(serverId);
        return data.items.map((item: Row) => ({ ...item, server_id: item.server_id || serverId }));
      } catch { return { failedServer: serverId }; }
    })).then(results => {
      if (!active) return;
      const failures = results.filter(result => !Array.isArray(result)).map(result => (result as Row).failedServer as string);
      setUsageForwardErrors(failures);
      setUsageForwards(results.flatMap(result => Array.isArray(result) ? result : []));
      setUsagePending(false);
    });
    return () => { active = false; };
  }, [baseUrl, role, tab, usageServers, request]);

  useEffect(() => {
    if (!baseUrl || role !== 'admin' || tab !== 'forwards') return;
    let active = true;
    request(`/api/v1/forwards?view=host-status&server_id=${encodeURIComponent(forwardServer)}`)
      .then(data => { if (active) { setForwards(data.items || []); setSectionErrors(current => ({ ...current, forwards: '' })); } })
      .catch(reason => { if (active) { setForwards([]); setSectionErrors(current => ({ ...current, forwards: reason instanceof Error ? reason.message : String(reason) })); } });
    return () => { active = false; };
  }, [baseUrl, role, tab, forwardServer, request]);

  const refreshMesh = useCallback(async (isActive: () => boolean = () => true, requestFresh = false) => {
    setMeshLoading(true); setMeshError('');
    try {
      const layout = await request('/api/v1/mesh/layout').catch((): ApiResult => ({ positions: {} }));

      // Central panels expose their in-memory routed status cache here. Reading it is
      // cheap and never starts a client-side SSH/status job; the server refreshes stale
      // cache entries and coalesces concurrent requests.
      let cache: ApiResult | null = null;
      if (!requestFresh) {
        try { cache = await readMeshCache(); }
        catch (reason) {
          const message = reason instanceof Error ? reason.message : String(reason);
          if (!/HTTP 404|HTTP 405/.test(message)) throw reason;
        }
      }
      if (cache) {
        const applyCache = (snapshot: ApiResult) => {
          const status = snapshot.status || snapshot.snapshot?.status || snapshot.snapshot || {};
          const hasStatus = Array.isArray(status.nodes) || Array.isArray(status.mesh_nodes);
          const operationRefreshing = snapshot.refreshing || snapshot.refresh?.state === 'queued' || snapshot.refresh?.state === 'running';
          if (hasStatus) {
            const knownServers = new Map(servers.map(server => [String(server.id), server]));
            const nodes = (status.nodes || status.mesh_nodes || []).map((node: Row) => ({ ...knownServers.get(String(node.id)), ...node }));
            if (isActive()) {
              setMesh({ ...status, nodes, mesh_nodes: nodes, links: status.links || status.mesh_links || [], positions: status.positions || snapshot.positions || layout.positions || {} });
              setMeshReady(true);
              setMeshMeta({
                updated_at: snapshot.updated_at || status.generated_at || null,
                age_seconds: snapshot.age_seconds,
                stale: Boolean(snapshot.stale || status.stale),
                refreshing: Boolean(operationRefreshing),
                last_error: snapshot.last_error || '',
              });
              if (snapshot.last_error && !nodes.length) setMeshError(String(snapshot.last_error));
            }
          } else if ('stale' in snapshot || 'refreshing' in snapshot || 'updated_at' in snapshot) {
            // A supported cache API can have no snapshot while its server-side warmup runs.
            if (isActive()) {
              setMeshReady(true);
              setMeshMeta({ updated_at: snapshot.updated_at || null, age_seconds: snapshot.age_seconds, stale: Boolean(snapshot.stale), refreshing: Boolean(operationRefreshing), last_error: snapshot.last_error || '' });
              if (snapshot.last_error) setMeshError(String(snapshot.last_error));
            }
          }
          return operationRefreshing;
        };

        let cacheRefreshing = applyCache(cache);
        if ('stale' in cache || 'refreshing' in cache || 'updated_at' in cache) {
          // Follow an in-progress central refresh with a short, bounded series of
          // coalesced cache reads. This never launches another status operation.
          const attempts = 12;
          const intervalMs = 5000;
          for (let attempt = 0; cacheRefreshing && attempt < attempts && isActive(); attempt++) {
            await new Promise(resolve => setTimeout(resolve, intervalMs));
            if (!isActive()) return;
            try {
              cache = await readMeshCache();
              if (!isActive()) return;
              cacheRefreshing = applyCache(cache);
            } catch (reason) {
              if (isActive()) {
                const message = reason instanceof Error ? reason.message : String(reason);
                setMeshMeta(current => ({ ...current, refreshing: false, last_error: message }));
              }
              return;
            }
          }
          return;
        }
      }

      // Older panels may expose a shared snapshot but not the routed-status cache.
      // Keep that read-only view as a compatibility fallback.
      if (!cache && !requestFresh) {
        const shared = await request('/api/v1/mesh/shared-view').catch((): ApiResult => ({ available: false }));
        if (shared.available && shared.snapshot?.source === 'central') {
          const knownServers = new Map(servers.map(server => [String(server.id), server]));
          const nodes = (shared.snapshot.nodes || shared.snapshot.mesh_nodes || []).map((node: Row) => ({ ...knownServers.get(String(node.id)), ...node }));
          if (isActive()) {
            setMesh({ ...shared.snapshot, nodes, mesh_nodes: nodes, positions: shared.snapshot.positions || layout.positions || {} });
            setMeshReady(true);
              setMeshMeta({ updated_at: shared.snapshot.generated_at || null, stale: false, refreshing: false });
          }
          return;
        }
      }

      // Older panels have no cache endpoint. Keep the existing asynchronous operation
      // flow as a compatibility fallback; never use it when the cache API is present.
      let job = await request('/api/v1/mesh/routed-status', 'POST', {});
      for (let attempt = 0; isActive() && job.state !== 'completed' && job.state !== 'failed' && attempt < 40; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        if (isActive()) job = await request('/api/v1/mesh/routed-status-operation', 'POST', {});
      }
      if (!isActive()) return;
      if (job.state !== 'completed' || !Array.isArray(job.result?.nodes)) throw new Error(job.error || (adminUi(language, 'خواندن وضعیت Mesh کامل نشد.', 'Mesh status did not complete.')));
      const knownServers = new Map(servers.map(server => [String(server.id), server]));
      const nodes = job.result.nodes.map((node: Row) => ({ ...knownServers.get(String(node.id)), ...node }));
      setMesh({ ...job.result, nodes, mesh_nodes: nodes, links: job.result.links || [], mesh_links: job.result.links || [], positions: layout.positions || {} });
      setMeshReady(true);
              setMeshMeta({ updated_at: job.result.generated_at || Math.floor(Date.now() / 1000), stale: false, refreshing: false });
    } catch (reason) {
      if (isActive()) setMeshError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (isActive()) setMeshLoading(false);
    }
  }, [request, readMeshCache, language, servers]);

  useEffect(() => {
    if (!baseUrl || !role || tab !== 'mesh') return;
    let active = true;
    void refreshMesh(() => active);
    return () => { active = false; };
  }, [baseUrl, role, tab, refreshMesh]);

  useEffect(() => {
    const nodes: Row[] = mesh.nodes || mesh.mesh_nodes || [];
    if (!selectedMeshServer && nodes.length) setSelectedMeshServer(String(nodes[0].id));
  }, [mesh, selectedMeshServer]);

  const refreshSelectedServerTunnels = useCallback(async (showLoading = false, isActive: () => boolean = () => true) => {
    if (!selectedMeshServer) return;
    if (showLoading) setSelectedTunnelsLoading(true);
    setSelectedTunnelsError('');
    try {
      let items: Row[];
      if (selectedMeshServer === 'local') {
        const data = await request('/api/v1/tunnels');
        items = await Promise.all((data.items || []).map(async (item: Row) => {
          try { return tunnelSummary({ ...item, ...await request(`/api/v1/tunnels/${encodeURIComponent(item.id)}`) }, 'local'); }
          catch { return tunnelSummary(item, 'local'); }
        }));
      } else {
        const data = await request(`/api/v1/servers/${encodeURIComponent(selectedMeshServer)}/tunnels`);
        const remoteItems = Array.isArray(data.items) ? data.items : Array.isArray(data.items?.items) ? data.items.items : [];
        items = remoteItems.map((item: Row) => tunnelSummary(item, selectedMeshServer));
      }
      if (isActive()) setSelectedServerTunnels(items);
    } catch (reason) {
      if (isActive()) setSelectedTunnelsError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (showLoading && isActive()) setSelectedTunnelsLoading(false);
    }
  }, [request, selectedMeshServer]);

  useEffect(() => {
    if (!selectedMeshServer || tab !== 'mesh' || !baseUrl) return;
    let active = true;
    setSelectedServerTunnels([]);
    const refresh = async (initial = false) => {
      if (initial) setSelectedTunnelsLoading(true);
      try {
        if (selectedMeshServer !== 'local') {
          try {
            const statusData = await request('/api/v1/servers/status');
            if (!active) return;
            const nextStatuses = statusData.items || [];
            setStatuses(nextStatuses);
            setMesh(current => {
              const liveById = new Map<string, Row>(nextStatuses.map((item: Row) => [String(item.id), item] as [string, Row]));
              const nodes: Row[] = current.nodes || current.mesh_nodes || [];
              const liveNodes = nodes.map(node => {
                const status = liveById.get(String(node.id));
                return status ? { ...node, reachable: status.reachable } : node;
              });
              return { ...current, nodes: liveNodes, mesh_nodes: liveNodes };
            });
            const status = nextStatuses.find((item: Row) => String(item.id) === selectedMeshServer);
            if (Array.isArray(status?.tunnels)) {
              setSelectedServerTunnels(status.tunnels.map((item: Row) => tunnelSummary(item, selectedMeshServer)));
              setSelectedTunnelsError('');
              return;
            }
          } catch {
            // Fall back to the server-scoped tunnel inventory if status polling is unavailable.
          }
        }
        await refreshSelectedServerTunnels(false, () => active);
      } catch (reason) {
        if (active) setSelectedTunnelsError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (active && initial) setSelectedTunnelsLoading(false);
      }
    };
    void refresh(true);
    const timer = setInterval(() => { void refresh(); }, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [baseUrl, tab, selectedMeshServer, request, refreshSelectedServerTunnels]);

  const submitAddress = async () => {
    const next = cleanBase(addressDraft);
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/.*)?$/i.test(next)) {
      setError(t.invalidAddress);
      return;
    }
    Keyboard.dismiss();
    setError('');
    await CookieManager.clearAll();
    await AsyncStorage.setItem(URL_KEY, next);
    leavingSession.current = false;
    setBaseUrl(next);
    setRole('');
  };

  const signIn = async () => {
    if (busy) return;
    leavingSession.current = false;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      const result = mfaChallenge
        ? await request('/api/v1/auth/mfa/verify', 'POST', { challenge: mfaChallenge, code: mfaCode })
        : await request('/api/v1/auth/login', 'POST', { username, password, remember_device: !!adminDevice?.rememberAdminDevice });
      setPassword('');
      setMfaCode('');
      if (result.mfa_required) {
        setMfaChallenge(result.challenge);
        return;
      }
      setMfaChallenge('');
      if (result.role === 'admin' && typeof result.device_key === 'string') {
        try { await adminDevice?.rememberAdminDevice?.(baseUrl, result.device_key); }
        catch { setError(adminUi(language,'ورود انجام شد، ولی این گوشی نتونست کلید ورود رو ذخیره کنه.','Signed in, but this phone could not save the sign-in key.')); }
      }
      setRole(result.role || 'viewer');
      await loadData();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    if (leavingSession.current) return;
    leavingSession.current = true;
    ++loadSequence.current;
    ++sessionEpoch.current;
    await deviceRenewal.current?.promise.catch(() => false);
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 6500);
    const logout = request('/api/v1/auth/logout', 'POST', {}, abort.signal).catch(() => undefined).finally(() => clearTimeout(timeout));
    const forgotten = await adminDevice?.forgetAdminDevice?.(baseUrl).catch(() => false);
    await logout;
    await CookieManager.clearAll();
    setReadyUsers(false); setAccounts([]); setForwardLoadedFor(null); setForwards([]);
    setRole('');
    setRefreshing(false);
    setMfaChallenge('');
    setMfaCode('');
    setPassword('');
    if (forgotten === false) setError(adminUi(language,'ورود روی گوشی پاک شد؛ لغو کلید روی سرور تأیید نشد.','Signed out locally; server-side key revocation could not be confirmed.'));
  };

  const refresh = () => { if (tab === 'outages') { setOutageReload(x => x+1); return; } if (tab === 'forwards') reloadForwardList(); void loadData(); };
  const confirmAction = (message: string, run: () => Promise<unknown>) => Alert.alert(t.confirm, message, [
    { text: t.cancel, style: 'cancel' }, { text: t.confirm, onPress: () => void run() },
  ]);
  const confirmSignOut = () => {
    setMoreOpen(false);
    Alert.alert(t.signOut, adminUi(language,
      'با خروج، کلید ورود روی این گوشی پاک می‌شه و برای ورود بعدی باید دوباره وارد حساب بشی.',
      'Signing out removes this phone’s sign-in key. You’ll need to sign in again.'), [
      {text:t.cancel,style:'cancel'},
      {text:t.signOut,style:'destructive',onPress:() => void signOut()},
    ]);
  };
  const operation = async (path: string, method = 'POST', payload: ApiResult = {}) => {
    try { await request(path, method, payload); await loadData(); return true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return false; }
  };

  const closeForm = () => {
    if (submitting.current) return;
    setForm(''); setFormValues({}); setError('');
  };
  const submitForm = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try { await saveForm(); } finally { submitting.current = false; setSaving(false); }
  };
  const saveForm = async () => {
    let saved = false;
    setError('');
    try {
      if (form === 'server') {
        saved = await operation('/api/v1/servers', 'POST', { action: 'add', id: formValues.id, host: formValues.host, user: formValues.user, ssh_password: formValues.ssh_password, location: formValues.location || 'abroad', install: false, auto_geoip: true });
      } else if (form === 'forward') {
        if (forwardScope.current !== forwardServer || forwardLoadedFor !== forwardServer) return;
        const ports = [Number(formValues.listen_port), Number(formValues.backend_port)];
        if (!formValues.id?.trim() || !formValues.tunnel_id?.trim() || !ports.every(port => Number.isInteger(port) && port > 0 && port <= 65535)) {
          setError(adminUi(language, 'شناسه، تونل و دو پورت معتبر وارد کنید.', 'Enter an ID, tunnel and two valid ports.'));
          return;
        }
        saved = await operation('/api/v1/forwards', 'POST', { action: 'create', server_id: forwardServer, id: formValues.id, listen_ip: formValues.listen_ip || '0.0.0.0', listen_port: Number(formValues.listen_port), backend_port: Number(formValues.backend_port), algorithm: formValues.algorithm || 'leastconn', backends: [{ tunnel_id: formValues.tunnel_id, weight: 1, role: 'primary' }], proxy_protocol: 'none', check_send_proxy: false, shutdown_sessions: false });
      } else if (form === 'proxy') {
        saved = await operation('/api/v1/proxy-lines', 'POST', { action: 'create', id: formValues.id, link: formValues.link });
      } else if (form === 'account') {
        saved = await operation('/api/v1/admin/accounts', 'POST', { action: 'create', name: formValues.name, password: formValues.password, role: formValues.role || 'viewer' });
      } else if (form === 'account-password') {
        saved = await operation('/api/v1/admin/accounts', 'POST', { action: 'password', name: formValues.name, password: formValues.password });
      } else if (form === 'wireguard') {
        const port = Number(formValues.port || 51820);
        const mtu = Number(formValues.mtu || 1400);
        if (!formValues.id || !formValues.server_a || !formValues.server_b || formValues.server_a === formValues.server_b || !Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(mtu) || mtu < 576 || mtu > 9000) {
          setError(adminUi(language, 'شناسه، دو سرور متفاوت، پورت و MTU معتبر وارد کنید.', 'Enter an ID, two different servers, a valid port and MTU.'));
          return;
        }
        saved = await operation('/api/v1/tunnels/wireguard-pair', 'POST', { action: 'create', id: formValues.id.trim(), server_a: formValues.server_a.trim(), server_b: formValues.server_b.trim(), host_a: formValues.host_a?.trim() || '', host_b: formValues.host_b?.trim() || '', inner_local: formValues.inner_local?.trim() || '', inner_peer: formValues.inner_peer?.trim() || '', interface: formValues.interface?.trim() || 'wg0', peer_interface: formValues.peer_interface?.trim() || 'wg1', port, keepalive: 0, mtu, direction: 'direct' });
      } else if (form === 'tunnel') {
        const { id, server_a, server_b, host_a, host_b } = formValues;
        if (!id?.trim() || !server_a || !server_b || server_a === server_b || !host_a?.trim() || !host_b?.trim()) {
          setError(adminUi(language, 'شناسه، دو سرور متفاوت و IP بیرونی هر دو سمت را وارد کنید.', 'Enter an ID, two different servers and both public endpoint addresses.'));
          return;
        }
        const common = { action: 'create', id: id.trim(), server_a, server_b, host_a: host_a.trim(), host_b: host_b.trim(), direction: 'direct' };
        if (tunnelTransport === 'wireguard') {
          saved = await operation('/api/v1/tunnels/wireguard-pair', 'POST', { ...common, inner_local: formValues.inner_local || '10.250.0.1/30', inner_peer: formValues.inner_peer || '10.250.0.2/30', interface: formValues.interface || 'wg0', peer_interface: formValues.peer_interface || 'wg1', port: Number(formValues.port || 51820), keepalive: 25, mtu: Number(formValues.mtu || 1400) });
        } else if (tunnelTransport === 'openvpn') {
          saved = await operation('/api/v1/tunnels/openvpn-pair', 'POST', { ...common, inner_local: formValues.inner_local || '10.250.0.1/30', inner_peer: formValues.inner_peer || '10.250.0.2/30', interface: formValues.interface || 'ovpn0', peer_interface: formValues.peer_interface || 'ovpn1', port: Number(formValues.port || 1194), mtu: Number(formValues.mtu || 1400) });
        } else if (tunnelTransport === 'backhaul') {
          const bytes = await Crypto.getRandomBytesAsync(32);
          const secret = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
          const secretFile = `/etc/backhaul/secrets/${id.trim()}.token`;
          const seeded: string[] = [];
          let pairRequestStarted = false;
          const port = Number(formValues.port || 18443);
          try {
            for (const server of [server_a, server_b]) {
              const secretPath = server === 'local' ? '/api/v1/tunnels/secrets' : `/api/v1/servers/${encodeURIComponent(server)}/secrets`;
              await request(secretPath, 'POST', { id: id.trim(), action: 'create', kind: 'token', value: secret });
              seeded.push(server);
            }
            const carrier = formValues.backhaul_carrier || 'tcp';
            const config = (mode: string, host: string) => ({ transport: 'backhaul', id: id.trim(), mode, carrier: 'tun', tun_carrier: carrier, encapsulation: 'tcp', secret_file: secretFile, secret_managed: true, tun_mtu: Number(formValues.mtu || 1400), health_port: 19080, ...(mode === 'server' ? { listen: `0.0.0.0:${port}` } : { peer: `${host}:${port}` }) });
            pairRequestStarted = true;
            await request('/api/v1/tunnels/backhaul-pair', 'POST', { id: id.trim(), servers: [server_a, server_b], configs: { [server_a]: config('client', host_b.trim()), [server_b]: config('server', host_a.trim()) } });
            saved = true;
            await loadData();
          } catch (reason) {
            // A timed-out pair request may have committed; keep its shared
            // secret rather than breaking an endpoint that was created.
            if (!pairRequestStarted) await Promise.all(seeded.map(server => {
              const secretPath = server === 'local' ? '/api/v1/tunnels/secrets' : `/api/v1/servers/${encodeURIComponent(server)}/secrets`;
              return request(secretPath, 'POST', { id: id.trim(), action: 'delete', kind: 'token' }).catch(() => undefined);
            }));
            setError(reason instanceof Error ? reason.message : String(reason));
          }
        } else if (tunnelTransport.startsWith('pango:')) {
          const [, pangoType, pangoTransport] = tunnelTransport.split(':');
          const forwardPorts = (formValues.forward_ports || '').split(',').map(value => value.trim()).filter(Boolean);
          if (pangoType === 'no-tun' && forwardPorts.length === 0) {
            setError(adminUi(language, 'برای Pango بدون TUN، پورت‌های فوروارد سمت سرور را وارد کنید.', 'Enter server-side forward ports for Pango No-TUN.'));
            return;
          }
          saved = await operation('/api/v1/tunnels/pango-pair', 'POST', { ...common, pango_type: pangoType, pango_transport: pangoTransport, ...(pangoType === 'no-tun' ? { forward_ports: forwardPorts } : {}), pool: Number(formValues.pool || 2), tun_mtu: Number(formValues.mtu || 1400), algorithm: formValues.algorithm || 'aes-256-gcm', tuning_profile: formValues.tuning_profile || 'balance', auto_tuning: false });
        } else {
          const transport = tunnelTransport;
          const endpoint = (host: string, peer: string, mode: string) => ({ id: id.trim(), transport, mode, interface: 'tun1', outer_local: host, outer_peer: peer, mtu: Number(formValues.mtu || 1400) });
          const config_a: Row = { ...endpoint(host_a.trim(), host_b.trim(), 'client'), role: 'client' };
          const config_b: Row = { ...endpoint(host_b.trim(), host_a.trim(), 'server'), role: 'server' };
          if (['gre', 'gretap', 'gre-fou'].includes(transport)) {
            const bytes = await Crypto.getRandomBytesAsync(4);
            const randomKey = (((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0) || 1;
            config_a.key = config_b.key = Number(formValues.key) || randomKey;
          }
          if (transport === 'sit-fou') {
            const innerLocal = formValues.inner_local?.trim() || '';
            const innerPeer = formValues.inner_peer?.trim() || '';
            const fouPort = Number(formValues.fou_port);
            if (!innerLocal || !innerPeer || innerLocal === innerPeer || !Number.isInteger(fouPort) || fouPort < 1 || fouPort > 65535) {
              setError(adminUi(language, 'برای SIT FoU دو IP داخلی IPv6 متفاوت و پورت FoU معتبر وارد کنید.', 'For SIT FoU, enter distinct inner IPv6 addresses and a valid FoU port.'));
              return;
            }
            Object.assign(config_a, { inner_local: innerLocal, inner_peer: innerPeer, fou_port: fouPort });
            Object.assign(config_b, { inner_local: innerPeer, inner_peer: innerLocal, fou_port: fouPort });
          }
          if (transport === 'esp') {
            const required = ['spi', 'peer_spi', 'enc_key', 'peer_enc_key', 'auth_key', 'peer_auth_key'];
            if (required.some(key => !formValues[key]?.trim())) {
              setError(adminUi(language, 'SPI و کلیدهای محلی و همتا را کامل کنید.', 'Enter both SPI values and local/peer encryption and authentication keys.'));
              return;
            }
            Object.assign(config_a, { spi: Number(formValues.spi), peer_spi: Number(formValues.peer_spi), enc_key: formValues.enc_key.trim(), peer_enc_key: formValues.peer_enc_key.trim(), auth_key: formValues.auth_key.trim(), peer_auth_key: formValues.peer_auth_key.trim() });
            Object.assign(config_b, { spi: Number(formValues.peer_spi), peer_spi: Number(formValues.spi), enc_key: formValues.peer_enc_key.trim(), peer_enc_key: formValues.enc_key.trim(), auth_key: formValues.peer_auth_key.trim(), peer_auth_key: formValues.auth_key.trim() });
          }
          saved = await operation('/api/v1/tunnels/native-pair', 'POST', { ...common, transport, config_a, config_b });
        }
      }
    } finally { if (saved) { if (form === 'forward') reloadForwardList(); setForm(''); setFormValues({}); } }
  };

  const isFa = isRtlLanguage(language);
  const statusLabel = (reachable?: boolean) => reachable === true ? t.active : reachable === false ? t.down : (adminUi(language, 'نامشخص', 'Unknown'));
  const tunnelHealth = (state?: string) => statusLabel(state === 'up' ? true : ['down', 'stopped'].includes(state || '') ? false : undefined);
  const targetText = (action: string, item: string, host: string) => adminSentence(language, '{0} «{1}» در «{2}»؟', '{0} “{1}” on “{2}”?', action, item, host);
  const pickStyle = (chosen: boolean) => ({ backgroundColor: chosen ? palette.navActive : palette.panelAlt, borderColor: chosen ? palette.accent : palette.line, borderRadius: palette.controlRadius });
  const pickInk = (chosen: boolean) => ({color: chosen ? palette.navActiveInk : palette.ink});
  const loadingLine = (label: string) => <View style={[styles.stateBlock, { borderColor: palette.line }]} accessibilityRole="progressbar"><ActivityIndicator color={palette.accent} /><Text style={styles.muted}>{label}</Text></View>;
  const runtimeVersion = statuses.find(item => item.id === 'local')?.app_version;
  const renderOverview = () => (
    <>
      <View style={[styles.overviewHero, { backgroundColor: palette.hero, borderColor: palette.isDark ? palette.line : palette.hero, borderRadius: palette.surfaceRadius }, isRtlLanguage(language) && styles.rtl]}>
        <View style={styles.overviewCopy}>
          <Text style={[styles.overviewEyebrow, isFa && styles.rtlText, { color: palette.heroMuted }]}>{t.networkOverview}</Text>
          <Text style={[styles.overviewTitle, isFa && styles.rtlText, { color: palette.heroInk }]}>{adminUi(language, 'وضعیت زیرساخت در یک نگاه', 'Your network at a glance')}</Text>
          <Text style={[styles.heroDescription, isFa && styles.rtlText, { color: palette.heroMuted }]}>{adminUi(language, 'وضعیت سرورها، تونل‌ها و مصرف منابع', 'Monitor your servers and connections.')}</Text>
        </View>
      </View>
      <View style={[styles.metrics, isRtlLanguage(language) && styles.rtl, compactMetrics && styles.metricsCompact]}>
        <Card><Text style={styles.metricCaption}>{t.serverCount}</Text><Text style={styles.metricValue}>{servers.length}</Text></Card>
        <Card><Text style={styles.metricCaption}>{t.tunnelCount}</Text><Text style={styles.metricValue}>{new Set(tunnels.map((item) => item.id)).size}</Text></Card>
        <Card><Text style={styles.metricCaption}>{adminUi(language, 'تونل فعال', 'Active tunnels')}</Text><Text style={[styles.metricValue, styles.green]}>{new Set(tunnels.filter((item) => item.health?.state === 'up').map((item) => item.id)).size}</Text></Card>
      </View>
      <Text style={[styles.sectionTitle, isFa && styles.rtlText]}>{adminUi(language, 'مصرف منابع سرورها', 'Server resources')}</Text>
      {resources.length === 0 && <Text style={styles.muted}>{adminUi(language, 'اطلاعات منابع در دسترس نیست.', 'Resource data is unavailable.')}</Text>}
      {resources.map((server, index) => {
        const sample = server.resources || server;
        const format = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)}%` : '—';
        const bytes = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value >= 1073741824 ? `${(value / 1073741824).toFixed(1)} GB` : `${(value / 1048576).toFixed(1)} MB` : '—';
        const rate = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB/s` : `${(value / 1024).toFixed(1)} KB/s` : '—';
        return <Card key={String(server.id || index)}><View style={[styles.sectionHeader, isRtlLanguage(language) && styles.rtl]}><Text style={styles.rowTitle}>{server.id === 'local' ? t.local : server.name || server.id}</Text><Text style={styles.muted}>{server.reachable === true ? t.active : server.reachable === false ? t.down : '—'}</Text></View>
          <View style={styles.resourceGrid}>{[['CPU', sample.cpu_percent, `Load · ${typeof sample.load_1m === 'number' ? sample.load_1m.toFixed(2) : '—'}`], ['RAM', sample.memory_percent, `${bytes(sample.memory_used_bytes)} / ${bytes(sample.memory_total_bytes)}`], ['Swap', sample.swap_percent, `${bytes(sample.swap_used_bytes)} / ${bytes(sample.swap_total_bytes)}`], [`Disk ${sample.disk_mount || '/'}`, sample.disk_percent, `${bytes(sample.disk_used_bytes)} / ${bytes(sample.disk_total_bytes)}`]].map(([label, percent, description]) => <View key={String(label)} style={[styles.resourceCell, compactMetrics && styles.fullTile]}><View style={[styles.resourceHeading, isFa && styles.rtl]}><Text style={styles.fieldLabel}>{label}</Text><Text style={styles.rowTitle}>{format(percent)}{typeof percent === 'number' && percent >= 85 ? (adminUi(language, ' · بالا', ' · High')) : ''}</Text></View><View style={[styles.resourceTrack, { backgroundColor: palette.raised, alignItems: isFa ? 'flex-end' : 'flex-start' }]}><View style={[styles.resourceFill, { backgroundColor: typeof percent === 'number' && percent >= 85 ? palette.danger : palette.accent, width: `${typeof percent === 'number' ? Math.min(100, Math.max(0, percent)) : 0}%` }]} /></View><Text style={styles.muted}>{description}</Text></View>)}</View>
          <View style={[styles.resourceNetwork, { backgroundColor: palette.panelAlt, borderRadius: Math.max(8, palette.controlRadius - 4) }]}><Text style={styles.muted}>{(sample.net_interfaces || []).join(', ') || 'Network'}</Text><Text style={styles.rowTitle}>↓ {rate(sample.download_bytes_per_sec)}    ↑ {rate(sample.upload_bytes_per_sec)}</Text></View>
          <Text style={styles.muted}>{typeof sample.uptime_seconds === 'number' ? `${adminUi(language, 'زمان فعالیت', 'Uptime')}: ${Math.floor(sample.uptime_seconds / 86400)}d ${Math.floor(sample.uptime_seconds % 86400 / 3600)}h` : ''}{sample.checked_at ? ` · ${new Date(sample.checked_at * 1000).toLocaleTimeString()}` : ''}</Text>
        </Card>;
      })}
      <Text style={[styles.sectionTitle, isFa && styles.rtlText]}>{t.servers}</Text>
      {servers.map((server) => {
        const status = statuses.find((item) => item.id === server.id);
        return <Card key={server.id}><Text style={styles.rowTitle}>{server.name || server.id}</Text><Text style={styles.muted}>{server.host || t.local} · {statusLabel(status?.reachable)}</Text></Card>;
      })}
      <Text style={[styles.sectionTitle, isFa && styles.rtlText]}>{t.tunnels}</Text>
      {tunnels.slice(0, 8).map((tunnel, index) => <Card key={`${tunnel.server_id}-${tunnel.id}-${index}`}><Text style={styles.rowTitle}>{tunnel.id}</Text><Text style={styles.muted}>{tunnel.type || tunnel.transport || 'Tunnel'} · {tunnelHealth(tunnel.health?.state)}</Text></Card>)}
    </>
  );

  const renderServers = () => (
    <>
      <View style={[styles.sectionHeader, isRtlLanguage(language) && styles.rtl]}><Text style={styles.sectionTitle}>{t.servers}</Text>{role === 'admin' && <Button label={t.addServer} onPress={() => { setForm('server'); setFormValues({ user: 'root', location: 'abroad' }); }} />}</View>
      {refreshing && !servers.length && loadingLine(adminUi(language, 'در حال دریافت سرورها…', 'Loading servers…'))}
      {!refreshing && !error && !servers.length && <Text style={styles.muted}>{t.empty}</Text>}
      {servers.map((server) => {
        const status = statuses.find((item) => item.id === server.id);
        return <Card key={server.id}>
          <View style={[styles.row, isRtlLanguage(language) && styles.rtl]}><View style={styles.grow}><Text style={styles.rowTitle}>{server.name || server.id}</Text><Text style={styles.muted}>{server.host} · {statusLabel(status?.reachable)}</Text><Text style={styles.muted}>v{status?.app_version || '—'} · {(status?.tunnels || []).length} {adminUi(language, 'تونل', 'tunnels')}</Text></View></View>
          {role === 'admin' && <View style={styles.actionRow}>
            <Button label={t.health} onPress={() => void operation(`/api/v1/servers/${encodeURIComponent(server.id)}/test`)} />
            <Button label={t.delete} danger onPress={() => confirmAction(`${server.id}?`, () => operation('/api/v1/servers', 'POST', { action: 'delete', id: server.id }))} />
          </View>}
        </Card>;
      })}
    </>
  );

  const renderTunnels = () => <>
    <View style={[styles.sectionHeader, isRtlLanguage(language) && styles.rtl]}><Text style={styles.sectionTitle}>{t.tunnels}</Text>{(role === 'admin' || role === 'operator') && <Button label={adminUi(language, 'ساخت تونل', 'Add tunnel')} onPress={() => { setError(''); setTunnelStep('type'); setForm('tunnel'); setTunnelTransport('wireguard'); setFormValues({ server_a: 'local', server_b: servers.find(server => server.id !== 'local')?.id || '', port: '51820', mtu: '1400', interface: 'wg0', peer_interface: 'wg1', host_a: '', host_b: '' }); }} />}</View>
    {refreshing && !tunnels.length && loadingLine(adminUi(language, 'در حال دریافت تونل‌ها…', 'Loading tunnels…'))}
    {!refreshing && !error && !tunnels.length && <Text style={styles.muted}>{t.empty}</Text>}
    {tunnels.map((tunnel, index) => {
      const serverId = tunnel.server_id || 'local';
      const path = serverId === 'local' ? `/api/v1/tunnels/${encodeURIComponent(tunnel.id)}` : `/api/v1/servers/${encodeURIComponent(serverId)}/tunnels/${encodeURIComponent(tunnel.id)}`;
      return <Card key={`${serverId}-${tunnel.id}-${index}`}>
        <Text style={styles.rowTitle}>{tunnel.id}</Text><Text style={styles.muted}>{serverId === 'local' ? t.local : serverId} · {tunnel.type || tunnel.transport || (adminUi(language, 'تونل', 'Tunnel'))} · {tunnelHealth(tunnel.health?.state)}</Text>
        {(role === 'admin' || role === 'operator') && <View style={[styles.actionRow, isFa && styles.rtl]}>
          {['down', 'stopped'].includes(tunnel.health?.state) && <Button label={t.start} onPress={() => confirmAction(targetText(t.start, tunnel.id, serverId === 'local' ? t.local : serverId), () => operation(`${path}/start`))} />}
          {tunnel.health?.state === 'up' && <><Button label={t.restart} onPress={() => confirmAction(targetText(t.restart, tunnel.id, serverId === 'local' ? t.local : serverId), () => operation(`${path}/restart`, 'POST', { servers: [serverId] }))} />
          <Button label={t.stop} onPress={() => confirmAction(targetText(t.stop, tunnel.id, serverId === 'local' ? t.local : serverId), () => operation(`${path}/stop`))} /></>}
          {role === 'admin' && <Button label={t.delete} danger onPress={() => confirmAction(targetText(t.delete, tunnel.id, serverId === 'local' ? t.local : serverId), () => operation(`${path}/delete`))} />}
        </View>}
      </Card>;
    })}
  </>;

  const renderMesh = () => {
    const nodes: Row[] = mesh.nodes || mesh.mesh_nodes || [];
    const links: Row[] = mesh.links || mesh.mesh_links || [];
    const selectedTunnels = selectedServerTunnels;
    const serverName = (id: string) => id === 'local' ? (adminUi(language, 'سرور مرکزی', 'Central server')) : servers.find(server => String(server.id) === id)?.name || id;
    const updatedAt = Number(meshMeta.updated_at || 0);
    const updatedLabel = updatedAt ? new Date(updatedAt * 1000).toLocaleString(formatLocale(language)) : '';
    return <><View style={[styles.sectionHeader, isRtlLanguage(language) && styles.rtl]}><Text style={styles.sectionTitle}>{t.mesh}</Text><Button label={refreshing || meshLoading ? (adminUi(language, 'در حال تازه‌سازی…', 'Refreshing…')) : t.refresh} onPress={() => void refreshMesh(() => true, true)} /></View>
      {meshLoading && nodes.length === 0 && <View style={[styles.stateBlock, { borderColor: palette.line }]} accessibilityRole="progressbar"><ActivityIndicator color={palette.accent} /><Text style={[styles.stateTitle, { color: palette.ink }]}>{adminUi(language, 'در حال دریافت وضعیت Mesh…', 'Loading Mesh status…')}</Text><Text style={[styles.stateDetail, { color: palette.muted }]}>{adminUi(language, 'در حال خواندن آخرین وضعیت ذخیره‌شده در پنل مرکزی.', 'Loading the latest status cached by the central panel.')}</Text></View>}
      {(meshMeta.stale || meshMeta.refreshing || meshMeta.updated_at) && <View style={[styles.stateBlock, { borderColor: meshMeta.stale ? palette.accent : palette.line }]} accessibilityRole="summary" accessibilityLiveRegion="polite"><Text style={[styles.stateTitle, { color: palette.ink }]}>{meshMeta.refreshing ? (adminUi(language, 'در حال به‌روزرسانی Mesh', 'Mesh is updating')) : meshMeta.stale ? (adminUi(language, 'نمایش آخرین وضعیت ذخیره‌شده', 'Showing the last cached Mesh status')) : (adminUi(language, 'وضعیت Mesh به‌روز است', 'Mesh status is current'))}</Text><Text style={[styles.stateDetail, { color: palette.muted }]}>{updatedLabel ? (adminSentence(language,'آخرین دریافت: {0}','Last updated: {0}',updatedLabel)) : (adminUi(language, 'هنوز وضعیت ذخیره‌شده‌ای موجود نیست.', 'No cached status is available yet.'))}{meshMeta.stale && !meshMeta.refreshing ? (adminUi(language, ' · ممکن است قدیمی باشد.', ' · It may be out of date.')) : ''}</Text></View>}
      {!!meshMeta.last_error && <Text style={[styles.stateDetail, { color: palette.danger }]} accessibilityLiveRegion="polite">{adminSentence(language,'به‌روزرسانی اخیر ناموفق بود: {0}','The latest refresh failed: {0}',meshMeta.last_error)}</Text>}
      {meshLoading && nodes.length > 0 && <View style={[styles.row, { justifyContent: 'center' }]} accessibilityRole="progressbar"><ActivityIndicator color={palette.accent} /><Text style={styles.muted}>{adminUi(language, 'در حال تازه‌سازی cache…', 'Refreshing cached status…')}</Text></View>}
      {!!meshError && <View style={[styles.stateBlock, { borderColor: palette.danger }]}><Text style={[styles.stateTitle, { color: palette.danger }]}>{adminUi(language, 'خواندن Mesh ناموفق بود', 'Mesh status could not be loaded')}</Text><Text style={[styles.stateDetail, { color: palette.muted }]}>{meshError}</Text><Button label={t.retry} onPress={() => void refreshMesh()} /></View>}
      {(!meshLoading && !meshError || nodes.length > 0) && !!(meshMeta.updated_at || nodes.length) && <Card><Text style={styles.metricValue}>{nodes.length} · {links.filter((link: Row) => link.active).length}/{links.length}</Text><Text style={styles.muted}>{adminUi(language, 'گره‌ها · لینک‌های فعال / کل', 'Nodes · active links / total')}</Text></Card>}
      {meshReady && !meshLoading && !meshError && nodes.length === 0 && <EmptyState title={adminUi(language, 'هنوز گره‌ای برای نمایش نیست', 'No Mesh nodes yet')} detail={adminUi(language, 'پنل وضعیت Mesh را با موفقیت برگرداند، اما گره‌ای برای نمایش وجود ندارد.', 'The panel returned Mesh status successfully, but there are no nodes to display.')} action={t.refresh} onAction={() => void refreshMesh()} />}
      {nodes.length > 0 && !!Object.keys(mesh.positions || {}).length && <MeshMap nodes={nodes} links={links} positions={mesh.positions || {}} baseUrl={baseUrl} title={adminUi(language, 'نقشه شبکه', 'Network map')} selectedId={selectedMeshServer} onSelect={id => setSelectedMeshServer(id)} />}
      {nodes.length > 0 && !Object.keys(mesh.positions || {}).length && <Text style={styles.muted}>{adminUi(language, 'مختصات نقشه از پنل دریافت نشد؛ برای جلوگیری از نمایش چیدمان حدسی، گره‌ها فقط در فهرست آمده‌اند.', 'The panel did not return map coordinates; nodes remain in the list instead of using guessed positions.')}</Text>}
      {!!nodes.length && <><Text style={styles.fieldLabel}>{adminUi(language, 'سرور انتخاب‌شده', 'Selected server')}</Text>
      <View style={[styles.tunnelTypeGrid, isRtlLanguage(language) && styles.rtl]}>{[{ id: 'local', name: t.local }, ...nodes.filter(node => String(node.id) !== 'local')].map(node => <Pressable key={String(node.id)} accessibilityRole="button" accessibilityState={{ selected: String(node.id) === selectedMeshServer }} onPress={() => setSelectedMeshServer(String(node.id))} style={[styles.button, styles.tunnelTypeOption, pickStyle(String(node.id) === selectedMeshServer)]}><Text style={[styles.buttonText, pickInk(String(node.id) === selectedMeshServer)]}>{node.name || node.id}</Text></Pressable>)}</View>
      {nodes.map((node: Row) => <Pressable key={node.id} accessibilityRole="button" accessibilityLabel={`${node.name || node.id}, ${adminUi(language, 'نمایش تونل‌ها', 'show tunnels')}`} accessibilityState={{ selected: String(node.id) === selectedMeshServer }} onPress={() => setSelectedMeshServer(String(node.id))}><Card><Text style={styles.rowTitle}>{node.name || node.id}</Text><Text style={styles.muted}>{node.host || node.mesh_ip || ''} · {(node.reachable ?? node.active) ? t.active : t.down}</Text></Card></Pressable>)}
      </>}
      {!!nodes.length && !!selectedMeshServer && <Card><Text style={styles.rowTitle}>{adminSentence(language,'تونل‌های {0}','Tunnels on {0}',serverName(selectedMeshServer))}</Text>
        {selectedTunnelsLoading && <View style={styles.row}><ActivityIndicator color={palette.accent} /><Text style={styles.muted}>{adminUi(language, 'در حال بارگذاری تونل‌ها…', 'Loading tunnels…')}</Text></View>}
        {!!selectedTunnelsError && <View><Text style={[styles.muted, { color: palette.danger }]}>{selectedTunnelsError}</Text><Button label={t.retry} onPress={() => void refreshSelectedServerTunnels(true)} /></View>}
        {!selectedTunnelsLoading && !selectedTunnelsError && selectedTunnels.length === 0 && <Text style={styles.muted}>{adminUi(language, 'برای این سرور تونلی ثبت نشده است.', 'No tunnels are registered for this server.')}</Text>}
        {selectedTunnels.map((tunnel, index) => {
          const tunnelType = tunnel.metadata?.transport || tunnel.kind || tunnel.transport || tunnel.type || 'Tunnel';
          const matchingEndpoints = [...new Set(tunnels.filter(item => String(item.id) === String(tunnel.id)).map(item => String(item.server_id || 'local')))];
          const peerHost = String(tunnel.metadata?.outer_peer || tunnel.metadata?.peer || '').split(':')[0];
          const peerServer = servers.find(server => String(server.host || '').toLowerCase() === peerHost.toLowerCase());
          const endpointNames = matchingEndpoints.length > 1
            ? matchingEndpoints.map(serverName).join(' ⇄ ')
            : `${serverName(selectedMeshServer)} ⇄ ${peerServer?.name || peerServer?.id || peerHost || (adminUi(language, 'سر مقابل نامشخص', 'Unknown peer'))}`;
          return <View key={`${tunnel.id}-${index}`} style={[styles.tunnelInfoRow, { borderTopColor: palette.line }, isRtlLanguage(language) && styles.rtl]}><View style={styles.grow}><Text style={styles.rowTitle}>{endpointNames}</Text><Text style={styles.muted}>{tunnel.id || '—'} · {tunnelType} · {tunnelHealth(tunnel.health?.state)}</Text></View></View>;
        })}
      </Card>}
    </>;
  };

  const runForwardAction = async (server: string, body: ApiResult) => {
    if (forwardScope.current !== server || forwardLoadedFor !== server || forwardMutating.current) return;
    forwardMutating.current = true;
    setForwardBusy(true);
    try { if (await operation('/api/v1/forwards', 'POST', { ...body, server_id: server })) reloadForwardList(); }
    finally { forwardMutating.current = false; setForwardBusy(false); }
  };

  const renderForwards = () => {
    if (role !== 'admin') return <Text style={styles.muted}>{t.adminOnly}</Text>;
    const ready = forwardLoadedFor === forwardServer;
    const failure = forwardFailure;
    const server = forwardServer;
    const host = server === 'local' ? t.local : servers.find(item => item.id === server)?.name || server;
    const add = () => { setError(''); setForm('forward'); setFormValues({listen_ip:'0.0.0.0', algorithm:'leastconn'}); };
    return <>
      <View style={[styles.sectionHeader, isFa && styles.rtl]}><Text style={styles.sectionTitle}>{t.forwards}</Text><Button label={t.addForward} disabled={!ready || !!failure || forwardBusy || refreshing} onPress={add} /></View>
      <Text style={[styles.fieldLabel, isFa && styles.rtlText]}>{adminUi(language, 'سرور ورودی', 'Listening server')}</Text>
      <View style={[styles.tunnelTypeGrid, isFa && styles.rtl, {marginBottom: 12}]}>
        {[{ id: 'local', name: t.local }, ...servers.filter(item => item.id !== 'local')].map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{selected: server === item.id, disabled: forwardBusy}} disabled={forwardBusy} onPress={() => {
          if (forwardScope.current === item.id || forwardMutating.current) return;
          forwardScope.current = item.id;
          setForwardLoadedFor(null); setForwardFailure(''); setForwards([]); setForwardServer(item.id);
        }} style={[styles.button, styles.tunnelTypeOption, pickStyle(server === item.id)]}><Text style={[styles.buttonText, pickInk(server === item.id)]}>{item.name || item.id}</Text></Pressable>)}
      </View>
      {!ready && !failure && loadingLine(adminUi(language, 'در حال بارگذاری فورواردهای سرور…', 'Loading forwards for this server…'))}
      {!!failure && <View style={[styles.stateBlock, {borderColor: palette.danger}]}><Text style={[styles.stateTitle, {color: palette.danger}]}>{failure}</Text><Button label={t.retry} onPress={reloadForwardList} /></View>}
      {ready && !failure && !forwards.length && !refreshing && <EmptyState title={adminUi(language, 'فورواردی برای این سرور ثبت نشده', 'No forwards on this server')} detail={host} action={t.addForward} onAction={add} />}
      {ready && !failure && forwards.map(forward => <Card key={forward.id}>
        <Text style={styles.rowTitle}>{forward.id}</Text><Text style={styles.muted}>{forward.listen_ip}:{forward.listen_port} → {forward.backend_port} · {statusLabel(forward.enabled)}</Text>
        <View style={[styles.forwardActions, isFa && styles.rtl]}>
          <Button buttonStyle={styles.forwardActionButton} disabled={forwardBusy || refreshing} label={forward.enabled ? t.stop : t.start} onPress={() => confirmAction(targetText(forward.enabled ? t.stop : t.start, forward.id, host), () => runForwardAction(server, { action: 'set-enabled', id: forward.id, enabled: !forward.enabled }))} />
          <Button buttonStyle={styles.forwardActionButton} disabled={forwardBusy || refreshing} label={t.delete} danger onPress={() => confirmAction(targetText(t.delete, forward.id, host), () => runForwardAction(server, { action: 'delete', id: forward.id }))} />
        </View>
      </Card>)}
    </>;
  };

  const renderUsage = () => {
    if (role !== 'admin') return <View style={[styles.stateBlock, { borderColor: palette.line }]}><Text style={[styles.stateTitle, { color: palette.ink }]}>{adminUi(language, 'مصرف ترافیک', 'Traffic usage')}</Text><Text style={[styles.stateDetail, { color: palette.muted }]}>{t.adminOnly}</Text></View>;
    const bytes = (value: unknown) => {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) return `0 ${adminUi(language, 'بایت', 'B')}`;
      const units = language === 'fa' ? ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'] : ['B', 'KB', 'MB', 'GB', 'TB'];
      const exponent = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
      return `${(n / Math.pow(1024, exponent)).toLocaleString(language, { maximumFractionDigits: exponent ? 2 : 0 })} ${units[exponent]}`;
    };
    const rate = (value: unknown) => `${bytes(value)}/${adminUi(language, 'ثانیه', 's')}`;
    const counter = (traffic?: Row | null) => Number(traffic?.received_bytes || 0) + Number(traffic?.sent_bytes || 0);
    const serverIds = [...new Set(['local', ...servers.map(server => String(server.id)), ...tunnels.map(item => String(item.server_id || item.traffic?.server_id || 'local')), ...usageForwards.map(item => String(item.server_id || 'local'))])];
    const selected = new Set(usageServers || serverIds);
    const label = (id: string) => id === 'local' ? t.local : servers.find(server => String(server.id) === id)?.name || id;
    const tunnelServer=(item:Row)=>String(item.traffic?.server_id||item.server_id||'local');
    const forwardServerId=(item:Row)=>String(item.server_id||'local');
    const scopedTunnels=distinctTrafficRows(tunnels,tunnelServer).filter(item=>selected.has(tunnelServer(item)));
    const scopedForwards=distinctTrafficRows(usageForwards,forwardServerId).filter(item=>selected.has(forwardServerId(item)));
    const series=trafficHistory.panel===baseUrl?trafficHistory.series:null;
    const statusesById = new Map([...statuses, ...resources.map(item => ({ ...statuses.find(status => status.id === item.id), ...item }))].map(item => [String(item.id || 'local'), item]));
    const chosenIds = serverIds.filter(id => selected.has(id));
    const serverRx = chosenIds.reduce((sum, id) => { const status = statusesById.get(id) || {}; const resource = status.resources || status; return sum + Number(resource.net_rx_bytes || 0); }, 0);
    const serverTx = chosenIds.reduce((sum, id) => { const status = statusesById.get(id) || {}; const resource = status.resources || status; return sum + Number(resource.net_tx_bytes || 0); }, 0);
    const received = serverRx + [...scopedTunnels, ...scopedForwards].reduce((sum, item) => sum + Number(item.traffic?.received_bytes || 0), 0);
    const sent = serverTx + [...scopedTunnels, ...scopedForwards].reduce((sum, item) => sum + Number(item.traffic?.sent_bytes || 0), 0);
    return <>
      <Text style={[styles.sectionTitle, isFa && styles.rtlText]}>{adminUi(language, 'مصرف ترافیک', 'Traffic usage')}</Text>
      <Text style={[styles.muted, { marginBottom: 12 }]}>{adminUi(language, 'نمودار سرعت از زمان باز کردن این صفحه نمونه می‌گیره. آمار حجم، شمارندهٔ تجمعیه.', 'Rate charts collect samples while this page is open. Volumes are cumulative counters.')}</Text>
      <Text style={[styles.fieldLabel, isFa && styles.rtlText]}>{adminUi(language, 'انتخاب چند سرور', 'Select servers')}</Text>
      <View style={[styles.actionRow, isFa && styles.rtl, { marginTop: 0 }]}>
        <Button label={adminUi(language, 'همه', 'All')} onPress={() => setUsageServers(serverIds)} />
        <Button label={adminUi(language, 'پاک‌کردن', 'Clear')} onPress={() => setUsageServers([])} />
      </View>
      <View style={[styles.tunnelTypeGrid, isFa && styles.rtl, { marginBottom: 12 }]}>
        {serverIds.map(id => <Pressable key={id} accessibilityRole="checkbox" accessibilityState={{ checked: selected.has(id) }} onPress={() => setUsageServers(current => {
          const next = new Set(current || serverIds);
          if (next.has(id)) next.delete(id); else next.add(id);
          return [...next];
        })} style={[styles.button, styles.tunnelTypeOption, pickStyle(selected.has(id))]}><Text style={[styles.buttonText, pickInk(selected.has(id))]}>{selected.has(id) ? '✓ ' : ''}{label(id)}</Text></Pressable>)}
      </View>
      <View style={[styles.usageGrid, isFa && styles.rtl]}>
        {[
          {caption: adminUi(language, 'جمع شمارنده‌ها (با احتمال هم‌پوشانی)', 'Combined counters (may overlap)'), value: usagePending ? null : bytes(received + sent), note: usagePending ? '' : `↓ ${bytes(received)} · ↑ ${bytes(sent)}`},
          {caption: adminUi(language, 'رابط شبکهٔ سرورها', 'Server interfaces'), value: chosenIds.some(id => { const row = statusesById.get(id); const sample = row?.resources || row; return sample?.net_rx_bytes != null || sample?.net_tx_bytes != null; }) ? bytes(serverRx + serverTx) : null},
          {caption: t.tunnels, value: scopedTunnels.length ? bytes(scopedTunnels.reduce((sum, item) => sum + counter(item.traffic), 0)) : null},
          {caption: t.forwards, value: usagePending || !scopedForwards.length ? null : bytes(scopedForwards.reduce((sum, item) => sum + counter(item.traffic), 0))},
        ].map((metric, i) => <View key={i} style={[styles.usageTile, compactMetrics && styles.fullTile, {backgroundColor: palette.panel, borderColor: palette.line, borderRadius: palette.surfaceRadius}]}>
          <Text style={[styles.metricCaption, isFa && styles.rtlText]}>{metric.caption}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.usageValue, isFa && styles.rtlText]}>{metric.value ?? '—'}</Text>
          {!!metric.note && <Text style={styles.metricFoot}>{metric.note}</Text>}
        </View>)}
      </View>
      {trafficPollFailed && <Text style={[styles.muted,isFa&&styles.rtlText]}>{adminUi(language, 'نمونهٔ تازه نرسید؛ نمودار آخرین داده‌های موجود رو نشون می‌ده.', 'No new sample received; showing the last available data.')}</Text>}
      {usagePending && loadingLine(adminUi(language, 'در حال دریافت شمارنده‌های فوروارد…', 'Loading forward counters…'))}
      {!!usageForwardErrors.filter(id => selected.has(id)).length && <Text style={[styles.muted, { marginVertical: 8 }]}>{adminSentence(language,'فهرست فوروارد این سرورها در دسترس نیست: {0}','Forward counters unavailable for: {0}',usageForwardErrors.filter(id => selected.has(id)).join(isRtlLanguage(language) ? '، ' : ', '))}</Text>}
      {chosenIds.map(id => {
        const serverTunnels = scopedTunnels.filter(item => String(item.traffic?.server_id || item.server_id || 'local') === id);
        const serverForwards = scopedForwards.filter(item => String(item.server_id || 'local') === id);
        const status = statusesById.get(id) || {};
        const resource = status.resources || status;
        const rxRate = Number(resource.download_bytes_per_sec || 0), txRate = Number(resource.upload_bytes_per_sec || 0);
        const all = [...serverTunnels, ...serverForwards];
        const latest = all.map(item => Number(item.traffic?.checked_at || 0)).filter(Boolean).sort((a, b) => b - a)[0];
        return <Card key={id}>
          <View style={[styles.row, isRtlLanguage(language) && styles.rtl]}><View style={styles.grow}><Text style={styles.rowTitle}>{label(id)}</Text><Text style={styles.muted}>{id}</Text></View><Text style={styles.rowTitle}>{bytes(all.reduce((sum, item) => sum + counter(item.traffic), 0))}</Text></View>
          <Text style={styles.muted}>{adminUi(language, 'نرخ زندهٔ رابط شبکه', 'Live network interface rate')}: ↓ {resource.download_bytes_per_sec == null ? '—' : rate(rxRate)} · ↑ {resource.upload_bytes_per_sec == null ? '—' : rate(txRate)}</Text>
          {(resource.net_rx_bytes != null || resource.net_tx_bytes != null) && <Text style={styles.muted}>{adminUi(language, 'شمارندهٔ رابط', 'Interface counters')}: ↓ {bytes(resource.net_rx_bytes)} · ↑ {bytes(resource.net_tx_bytes)}{resource.checked_at ? ` · ${new Date(resource.checked_at * 1000).toLocaleTimeString(formatLocale(language))}` : ''}</Text>}
          {!!latest && <Text style={styles.muted}>{adminUi(language, 'آخرین نمونه', 'Latest sample')}: {new Date(latest * 1000).toLocaleString(formatLocale(language))}</Text>}
          <TrafficRateChart language={language} palette={palette} points={series?.get(id)||noTraffic} />
          <TrafficVolumeChart language={language} palette={palette} buckets={([[t.tunnels,serverTunnels],[t.forwards,serverForwards]] as const)
            .flatMap(([name,items])=>items.length?[{label:name,
              rx:items.reduce((sum,item)=>sum+(finiteMetric(item.traffic?.received_bytes)??0),0),
              tx:items.reduce((sum,item)=>sum+(finiteMetric(item.traffic?.sent_bytes)??0),0)}]:[])} />
          <Text style={[styles.sectionTitle, isFa && styles.rtlText]}>{t.tunnels}</Text>
          {serverTunnels.map((item, index) => <View key={`t-${item.id}-${index}`} style={[styles.usageRow, isFa && styles.rtl, {borderTopColor: palette.line}]}><View style={styles.grow}><Text style={styles.rowTitle}>{item.id}</Text><Text style={styles.muted}>{adminUi(language, 'دریافت', 'Received')} {bytes(item.traffic?.received_bytes)} · {adminUi(language, 'ارسال', 'Sent')} {bytes(item.traffic?.sent_bytes)}</Text></View><Text style={styles.rowTitle}>{bytes(counter(item.traffic))}</Text></View>)}
          {serverTunnels.length === 0 && <Text style={styles.muted}>{adminUi(language, 'شمارندهٔ تونلی موجود نیست.', 'No tunnel counters available.')}</Text>}
          <Text style={[styles.sectionTitle, isFa && styles.rtlText]}>{t.forwards}</Text>
          {serverForwards.map((item, index) => <View key={`f-${item.id}-${index}`} style={[styles.usageRow, isFa && styles.rtl, {borderTopColor: palette.line}]}><View style={styles.grow}><Text style={styles.rowTitle}>{item.id}</Text><Text style={styles.muted}>{adminUi(language, 'دریافت', 'Received')} {bytes(item.traffic?.received_bytes)} · {adminUi(language, 'ارسال', 'Sent')} {bytes(item.traffic?.sent_bytes)}</Text></View><Text style={styles.rowTitle}>{bytes(counter(item.traffic))}</Text></View>)}
          {!usagePending && serverForwards.length === 0 && <Text style={styles.muted}>{adminUi(language, 'شمارندهٔ فوروارد موجود نیست.', 'No forward counters available.')}</Text>}
        </Card>;
      })}
      <Text style={[styles.muted, { marginTop: 4 }]}>{adminUi(language, 'حجم رابط شبکه، تونل و فوروارد از منابع جداست و ممکنه هم‌پوشانی داشته باشه.', 'Interface, tunnel and forward counters are separate and may overlap.')}</Text>
    </>;
  };

  const renderSettings = () => <>
    <Text accessibilityRole="header" style={[styles.sectionTitle, isFa && styles.rtlText]}>{adminUi(language, 'تنظیمات پنل', 'Panel settings')}</Text>
    <Card><Text style={styles.rowTitle}>{adminUi(language, 'نسخهٔ runtime پنل', 'Panel runtime version')}</Text><Text style={styles.metricValue}>{runtimeVersion || '—'}</Text></Card>
    {statuses.filter(item => item.id !== 'local').map(item => <Card key={`version-${item.id}`}><Text style={styles.rowTitle}>{item.id}</Text><Text style={styles.muted}>{adminUi(language, 'نسخهٔ runtime سرور', 'Server runtime version')}: {item.app_version || '—'}</Text></Card>)}
    <Card><Text style={styles.rowTitle}>{t.role}</Text><Text style={styles.muted}>{role || '—'}</Text></Card>
    <Card>
      <Text style={[styles.rowTitle,isFa && styles.rtlText]}>{adminUi(language, 'اتصال به پنل', 'Panel connection')}</Text>
      <Button label={t.refresh} onPress={refresh} />
      <Button label={t.panelAddress} onPress={() => { setRole(''); setBaseUrl(''); setAddressDraft(baseUrl); }} />
      <Button label={t.signOut} danger onPress={confirmSignOut} />
    </Card>
  </>;

  const renderProxy = () => <>
    <View style={[styles.sectionHeader, isRtlLanguage(language) && styles.rtl]}><Text style={styles.sectionTitle}>{t.proxy}</Text><Button label={adminUi(language, 'افزودن خط', 'Add line')} onPress={() => { setError(''); setForm('proxy'); setFormValues({}); }} /></View>
    {!!sectionErrors.proxy && <View style={[styles.stateBlock, { borderColor: palette.danger }]}><Text style={[styles.stateTitle, { color: palette.danger }]}>{adminUi(language, 'خطوط پروکسی بارگذاری نشدند', 'Proxy lines could not be loaded')}</Text><Text style={[styles.stateDetail, { color: palette.muted }]}>{sectionErrors.proxy}</Text><Button label={t.retry} onPress={refresh} /></View>}
    {refreshing && !sectionErrors.proxy && proxyLines.length === 0 && <View style={[styles.stateBlock, { borderColor: palette.line }]}><ActivityIndicator color={palette.accent} /><Text style={[styles.stateTitle, { color: palette.ink }]}>{adminUi(language, 'در حال بارگذاری خطوط پروکسی…', 'Loading proxy lines…')}</Text></View>}
    {!refreshing && !sectionErrors.proxy && proxyLines.length === 0 && <EmptyState title={adminUi(language, 'خط پروکسی ثبت نشده', 'No proxy lines configured')} detail={adminUi(language, 'برای شروع، یک خط VLESS، VMess یا Trojan از دکمهٔ بالا اضافه کن.', 'Add a VLESS, VMess, or Trojan line with the button above to get started.')} action={t.refresh} onAction={refresh} />}
    {proxyLines.map((item, index) => <Card key={String(item.id || index)}><Text style={styles.rowTitle}>{item.name || item.id || '—'}</Text><Text style={styles.muted}>{item.protocol || item.type || '—'} · {item.host || item.server || '—'}</Text><Button danger label={t.delete} onPress={() => confirmAction(String(item.id), async () => { await operation('/api/v1/proxy-lines', 'POST', { action: 'delete', id: item.id }); })} /></Card>)}
  </>;
  const renderUsers = () => <>
    <View style={[styles.sectionHeader, isRtlLanguage(language) && styles.rtl]}><Text style={styles.sectionTitle}>{t.users}</Text><Button label={adminUi(language, 'ساخت کاربر', 'Add user')} onPress={() => { setForm('account'); setFormValues({ role: 'viewer' }); }} /></View>
    {!!sectionErrors.users && <Text style={styles.error}>{sectionErrors.users}</Text>}
    {!readyUsers && !error && !sectionErrors.users && loadingLine(adminUi(language, 'در حال دریافت کاربران…', 'Loading users…'))}
    {readyUsers && !sectionErrors.users && accounts.length === 0 && <Text style={styles.muted}>{t.empty}</Text>}
    {accounts.map((item, index) => <Card key={String(item.name || index)}>
      <Text style={styles.rowTitle}>{item.name || '—'}</Text>
      <Text style={styles.muted}>{item.role || '—'} · {item.totp_enabled ? (adminUi(language, 'تأیید دومرحله‌ای فعال', 'Two-factor enabled')) : (adminUi(language, 'تأیید دومرحله‌ای خاموش', 'Two-factor disabled'))}</Text>
      <View style={styles.actionRow}>
        <Button label={adminUi(language, 'تغییر گذرواژه', 'Change password')} onPress={() => { setError(''); setForm('account-password'); setFormValues({ name: item.name }); }} />
        {item.name !== username && <Button label={adminUi(language, 'بازنشانی دومرحله‌ای', 'Reset two-factor')} onPress={() => confirmAction(adminSentence(language,'ورود دومرحله‌ای {0} بازنشانی و نشست‌های او لغو شود؟','Reset two-factor authentication and sessions for {0}?',item.name), () => operation('/api/v1/admin/accounts', 'POST', { action: 'mfa-reset', name: item.name }))} />}
        {item.name !== username && <Button danger label={adminUi(language, 'لغو دسترسی', 'Revoke access')} onPress={() => confirmAction(adminSentence(language,'دسترسی {0} لغو شود؟','Revoke access for {0}?',item.name), () => operation('/api/v1/admin/accounts', 'POST', { action: 'revoke', name: item.name }))} />}
      </View>
    </Card>)}
  </>;

  const outageTitle = adminUi(language, 'هشدارهای قطعی', 'Outage alerts');
  const renderOutages = () => <>
    <Text accessibilityRole="header" style={[styles.sectionTitle, isFa && styles.rtlText]}>{outageTitle}</Text>
    {Platform.OS==='android' && outageMonitor && <Card>
      {!outageMonitor.paired ? <Text style={styles.muted}>{adminUi(language,'بعد از به‌روزرسانی پنل، برای فعال کردن اعلان‌ها یک بار دوباره وارد حساب شو.','After updating the panel, sign in once again to enable phone alerts.')}</Text> : <>
        <Text style={styles.muted}>{adminUi(language,'هشدارها مستقیم از پنل می‌رسن. اندروید برای پایش پس‌زمینه یک اعلان ثابت نشون می‌ده.','Alerts come directly from the panel. Android shows a persistent notification for background monitoring.')}</Text>
        <View style={styles.actionRow}>
          {!outageMonitor.running && <Button disabled={outageControlBusy} label={adminUi(language,'فعال کردن اعلان گوشی','Enable phone alerts')} onPress={() => void setOutageAlerts(true)}/>}
          {outageMonitor.configured && <Button disabled={outageControlBusy} label={adminUi(language,'خاموش کردن اعلان گوشی','Turn off phone alerts')} onPress={() => void setOutageAlerts(false)}/>}
        </View>
        {!!outageControlError && <Text accessibilityLiveRegion="polite" style={styles.error}>{outageControlError}</Text>}
      </>}
    </Card>}

    {outageState === 'loading' && loadingLine(t.loading)}
    {outageState === 'unavailable' && <Card>
      <Text style={styles.muted}>{adminUi(language,'گزارش هشدارهای پنل در دسترس نیست.','The panel’s outage feed is unavailable.')}</Text>
      <Button label={adminUi(language,'دوباره تلاش کن','Try again')} onPress={() => setOutageReload(x => x+1)} />
    </Card>}
    {outageState === 'ready' && !outages.length && <Text style={styles.muted}>{adminUi(language,'هنوز هشدار قطعی ثبت نشده.','No outage alerts yet.')}</Text>}
    {outageState === 'ready' && outages.map(item => <Card key={item.id}>
      <Text style={[styles.rowTitle,{color:item.state==='up'?palette.success:palette.danger}]}>{item.state === 'up'
        ? adminUi(language,'دوباره وصل شد','Recovered') : adminUi(language,'قطع شد','Outage confirmed')}</Text>
      <Text style={styles.muted}>{item.kind==='server'?adminUi(language,'سرور','Server'):adminUi(language,'تونل','Tunnel')}: {item.target}</Text>
      <Text style={styles.muted}>{new Date(item.occurred*1000).toLocaleString(formatLocale(language))}</Text>
    </Card>)}
  </>;

  const bodyForTab = () => {
    if (tab === 'overview') return renderOverview();
    if (tab === 'usage') return renderUsage();
    if (tab === 'servers') return renderServers();
    if (tab === 'tunnels') return renderTunnels();
    if (tab === 'mesh') return renderMesh();
    if (tab === 'forwards') return renderForwards();
    if (tab === 'proxy') return renderProxy();
    if (tab === 'users') return renderUsers();
    if (tab === 'outages') return role === 'admin' ? renderOutages() : null;
    return renderSettings();
  };

  const primaryTabs: Tab[] = ['overview', 'servers', 'tunnels'];
  const secondaryTabs: Tab[] = role === 'admin'
    ? ['usage', 'proxy', 'users', 'outages', 'settings']
    : ['settings'];
  const connectionTabs: Tab[] = role === 'admin' ? ['tunnels', 'forwards', 'mesh'] : ['tunnels', 'mesh'];
  const activeMore = secondaryTabs.includes(tab);
  const tabName = (key: Tab) => key === 'outages' ? outageTitle : key === 'settings' ? (adminUi(language, 'تنظیمات پنل', 'Panel settings')) : t[key];
  const moreLabel = adminUi(language, 'بیشتر', 'More');
  const openTab = (next: Tab) => {
    setMoreOpen(false);
    setError('');
    setTab(next);
  };
  useEffect(() => {
    if (!role) { setMoreOpen(false); setTab('overview'); }
    else if (role !== 'admin' && ['usage', 'forwards', 'proxy', 'users', 'outages'].includes(tab)) setTab('overview');
  }, [role, tab]);

  const commonTunnelFields: Array<[string, string]> = [
    ['id', t.id], ['server_a', adminUi(language, 'شناسه سرور اول', 'First server ID')], ['server_b', adminUi(language, 'شناسه سرور دوم', 'Second server ID')],
    ['host_a', adminUi(language, 'IP یا میزبان عمومی A', 'Public IP / host A')], ['host_b', adminUi(language, 'IP یا میزبان عمومی B', 'Public IP / host B')],
  ];
  const tunnelFields: Array<[string, string]> = form === 'wireguard'
    ? [...commonTunnelFields, ['inner_local', adminUi(language, 'IP داخلی A / CIDR', 'Inner IP A / CIDR')], ['inner_peer', adminUi(language, 'IP داخلی B / CIDR', 'Inner IP B / CIDR')], ['interface', adminUi(language, 'رابط شبکه A', 'Interface A')], ['peer_interface', adminUi(language, 'رابط شبکه B', 'Interface B')], ['port', adminUi(language, 'پورت UDP', 'UDP port')], ['mtu', 'MTU']]
    : form !== 'tunnel' ? [] : [
      ...commonTunnelFields,
      ...(tunnelTransport === 'openvpn' ? [['inner_local', adminUi(language, 'IP داخلی A / CIDR', 'Inner IP A / CIDR')], ['inner_peer', adminUi(language, 'IP داخلی B / CIDR', 'Inner IP B / CIDR')], ['interface', adminUi(language, 'رابط شبکه A', 'Interface A')], ['peer_interface', adminUi(language, 'رابط شبکه B', 'Interface B')], ['port', adminUi(language, 'پورت UDP', 'UDP port')], ['mtu', 'MTU']] as Array<[string, string]> : []),
      ...(tunnelTransport === 'backhaul' ? [['port', adminUi(language, 'پورت شنود Backhaul', 'Backhaul listen port')], ['mtu', 'TUN MTU']] as Array<[string, string]> : []),
      ...(tunnelTransport.startsWith('pango:') ? [['mtu', 'TUN MTU'], ['pool', adminUi(language, 'مخزن اتصال\u200cها', 'Connection pool')], ...(tunnelTransport.startsWith('pango:no-tun:') ? [['forward_ports', adminUi(language, 'پورت‌های فوروارد روی سمت سرور (جداشده با کاما)', 'Server-side forward ports (comma separated)')]] : [])] as Array<[string, string]> : []),
      ...(NATIVE_TUNNEL_TYPES.some(type => type === tunnelTransport) ? [['mtu', 'MTU'], ...(['gre', 'gretap', 'gre-fou'].includes(tunnelTransport) ? [['key', adminUi(language, 'کلید GRE (اختیاری)', 'GRE key (optional)')]] : []), ...(tunnelTransport === 'sit-fou' ? [['inner_local', adminUi(language, 'IPv6 داخلی A / پیشوند', 'Inner IPv6 A / prefix')], ['inner_peer', adminUi(language, 'IPv6 داخلی B / پیشوند', 'Inner IPv6 B / prefix')], ['fou_port', adminUi(language, 'پورت UDP سرویس FoU', 'FoU UDP port')]] : []), ...(tunnelTransport === 'esp' ? [['spi', adminUi(language, 'SPI محلی', 'SPI local')], ['peer_spi', adminUi(language, 'SPI همتا', 'SPI peer')], ['enc_key', adminUi(language, 'کلید رمزنگاری AES محلی (هگز)', 'AES encryption key local (hex)')], ['peer_enc_key', adminUi(language, 'کلید رمزنگاری AES همتا (هگز)', 'AES encryption key peer (hex)')], ['auth_key', adminUi(language, 'کلید HMAC محلی (هگز)', 'HMAC key local (hex)')], ['peer_auth_key', adminUi(language, 'کلید HMAC همتا (هگز)', 'HMAC key peer (hex)')]] : [])] as Array<[string, string]> : []),
    ];

  return (
      <ThemeContext.Provider value={palette}>
    <InsetsSafeAreaView edges={['top']} style={[styles.safe, { backgroundColor: palette.page }]}>
      <ScreenHalo palette={palette} />
      <StatusBar style={palette.isDark ? 'light' : 'dark'} />
      <AppHeader language={language} baseUrl={baseUrl} panelLabel={role ? t.connected : t.panelAddress} brandSubtitle={t.controlCenter} runtimeVersion={runtimeVersion} palette={palette} onOpenSettings={() => { Keyboard.dismiss(); setSettingsStart('appearance'); setAppSettingsOpen(true); }} onSwitchMode={onExitMode} onToggleLanguage={() => { Keyboard.dismiss(); setSettingsStart('language'); setAppSettingsOpen(true); }} />
      {!baseUrl ? <KeyboardAvoidingView style={styles.keyboardPage} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={insets.top + 78}>
        <ScrollView contentContainerStyle={[styles.authPage,{paddingBottom:Math.max(34,insets.bottom+12)}]} keyboardShouldPersistTaps="handled">
        <AuthIntro rtl={isRtlLanguage(language)} eyebrow={t.secureAccess} title={t.addressTitle} subtitle={t.addressHint} />
        <View style={[styles.authCard, { backgroundColor: palette.isGlass && palette.glass ? palette.glass.sheet : palette.panel, borderColor: palette.isGlass && palette.glass ? palette.glass.border : palette.line, borderRadius: palette.surfaceRadius }, !palette.isDark && styles.lightCardElevation]}>
          <Field label={t.panelAddress} rtl={isRtlLanguage(language)} ltrValue value={addressDraft} onChangeText={setAddressDraft} keyboardType="url" onSubmit={() => void submitAddress()} />
          {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
          <Button primary label={t.saveAddress} onPress={() => void submitAddress()} />
        </View>
        <Text style={styles.secureNote}>{t.secureHint}</Text>
        </ScrollView>
      </KeyboardAvoidingView> : !role ? <KeyboardAvoidingView style={styles.keyboardPage} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={insets.top + 78}>
        <ScrollView contentContainerStyle={[styles.authPage,{paddingBottom:Math.max(34,insets.bottom+12)}]} keyboardShouldPersistTaps="handled">
        <AuthIntro rtl={isRtlLanguage(language)} eyebrow={t.secureAccess} title={mfaChallenge ? t.mfa : t.login} subtitle={t.loginHint} />
        <View style={[styles.authCard, { backgroundColor: palette.isGlass && palette.glass ? palette.glass.sheet : palette.panel, borderColor: palette.isGlass && palette.glass ? palette.glass.border : palette.line, borderRadius: palette.surfaceRadius }, !palette.isDark && styles.lightCardElevation]}>
          {!mfaChallenge && <><Field rtl={isRtlLanguage(language)} label={t.username} value={username} onChangeText={setUsername} /><Field rtl={isRtlLanguage(language)} label={t.password} value={password} onChangeText={setPassword} secureTextEntry onSubmit={() => void signIn()} /></>}
          {!!mfaChallenge && <Field rtl={isRtlLanguage(language)} label={t.mfa} value={mfaCode} onChangeText={setMfaCode} keyboardType="number-pad" ltrValue onSubmit={() => void signIn()} />}
          {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel={t.login} accessibilityState={{busy,disabled:busy}} disabled={busy} onPress={() => void signIn()} style={[styles.primaryButton, { backgroundColor: palette.accent, borderRadius: palette.controlRadius }, busy && styles.disabledButton]}>{busy ? <ActivityIndicator color={palette.actionInk} /> : <Text style={[styles.primaryText, { color: palette.actionInk }]}>{t.login}</Text>}</Pressable>
          <Button quiet label={t.panelAddress} onPress={() => { setBaseUrl(''); setError(''); }} />
        </View>
        <Text style={styles.secureNote}>{t.secureHint}</Text>
        </ScrollView>
      </KeyboardAvoidingView> : <>
        {busy && <ActivityIndicator color={palette.accent} style={styles.spinner} />}
        {!!error && <Pressable onPress={() => setError('')}><Text style={[styles.errorBanner, { backgroundColor: palette.dangerSoft, color: palette.danger }]}>{error}</Text></Pressable>}
        <ScrollView key={tab} style={styles.content} contentContainerStyle={styles.contentInner} refreshControl={<RefreshControl refreshing={tab==='outages'?outageState==='loading':refreshing} onRefresh={refresh} tintColor={palette.accent} colors={[palette.accent]} progressBackgroundColor={palette.panel} />}>
          {connectionTabs.includes(tab) && <View accessibilityRole="tablist" style={[styles.networkTabs,isFa && styles.rtl,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
            {connectionTabs.map(key => <Pressable key={key} accessibilityRole="tab" accessibilityState={{selected:tab===key}}
              onPress={() => openTab(key)} style={[styles.networkTab,{borderRadius:palette.controlRadius},tab===key && {backgroundColor:palette.accentSoft}]}>
              <Text style={[styles.bottomNavLabel,{color:tab===key ? palette.ink : palette.muted},tab===key && styles.bottomNavLabelActive]}>{tabName(key)}</Text>
            </Pressable>)}
          </View>}
          {bodyForTab()}
        </ScrollView>
      </>}
      {!!role && <View accessibilityRole="tablist" style={[styles.bottomNav, isFa && styles.rtl, {backgroundColor: palette.isGlass && palette.glass ? palette.glass.nav : palette.nav, borderTopColor: palette.isGlass && palette.glass ? palette.glass.border : palette.line, paddingBottom: Math.max(insets.bottom, 8)}]}>
        {([...primaryTabs, 'more'] as (Tab | 'more')[]).map(key => {
          const selected = key === 'more' ? activeMore : key === 'tunnels' ? connectionTabs.includes(tab) : tab === key;
          const label = key === 'more' ? moreLabel : key === 'tunnels' ? (adminUi(language, 'شبکه', 'Network')) : tabName(key);
          const iconColor = selected ? palette.accent : palette.muted;
          return <Pressable key={key} accessibilityRole={key === 'more' ? 'button' : 'tab'} accessibilityLabel={key === 'more' && activeMore ? `${label}: ${tabName(tab)}` : label} accessibilityState={key === 'more' ? {selected, expanded: moreOpen} : {selected}} onPress={() => key === 'more' ? setMoreOpen(true) : openTab(key)} android_ripple={{color: palette.accentSoft}} style={styles.bottomNavItem}>
            <View style={[styles.bottomNavIcon, {borderRadius:palette.controlRadius}, selected && {backgroundColor: palette.accentSoft}]}><NavigationIcon name={key} color={iconColor} /></View>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} style={[styles.bottomNavLabel, {color: iconColor}, selected && styles.bottomNavLabelActive]}>{label}</Text>
          </Pressable>;
        })}
      </View>}
      <SharedSettings initialSection={settingsStart} visible={appSettingsOpen} onClose={() => setAppSettingsOpen(false)} layoutTheme={layoutTheme} colorScheme={colorScheme} onSelectTheme={onSelectTheme} language={language} onSelectLanguage={onSelectLanguage} />
      <Modal visible={moreOpen && !!role} transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={() => setMoreOpen(false)}>
        <View style={styles.moreOverlay}>
          <Pressable accessibilityRole="button" accessibilityLabel={adminUi(language, 'بستن منو', 'Close menu')} onPress={() => setMoreOpen(false)} style={StyleSheet.absoluteFill} />
          <View accessibilityViewIsModal style={[styles.moreSheet, {borderTopLeftRadius:palette.surfaceRadius,borderTopRightRadius:palette.surfaceRadius,backgroundColor: palette.panel, borderColor: palette.line, paddingBottom: Math.max(insets.bottom, 12)}]}>
            <View style={[styles.moreHandle, {backgroundColor: palette.line}]} />
            <View style={[styles.moreHeading, isFa && styles.rtl]}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, {color: palette.ink}]}>{adminUi(language, 'بخش‌های دیگر', 'More sections')}</Text>
              <Button quiet label={adminUi(language, 'بستن', 'Close')} onPress={() => setMoreOpen(false)} />
            </View>
            <ScrollView bounces={false} contentContainerStyle={styles.moreList}>
              {secondaryTabs.map(key => <Pressable key={key} accessibilityRole="button" accessibilityState={{selected: tab === key}} onPress={() => openTab(key)} android_ripple={{color: palette.accentSoft}} style={[styles.moreRow, isFa && styles.rtl, tab === key && {backgroundColor: palette.accentSoft}]}>
                <NavigationIcon name={key} color={tab === key ? palette.accent : palette.muted} />
                <Text style={[styles.moreLabel, isFa && styles.rtlText, {color: palette.ink}]}>{tabName(key)}</Text>
                {tab === key && <NavigationIcon name="check" color={palette.accent} />}
              </Pressable>)}
              <Pressable accessibilityRole="button" accessibilityLabel={t.signOut} onPress={confirmSignOut}
                android_ripple={{color:palette.panelAlt}} style={[styles.moreRow, isFa && styles.rtl]}>
                <NavigationIcon name="signOut" color={palette.danger} />
                <Text style={[styles.moreLabel,isFa && styles.rtlText,{color:palette.danger}]}>{t.signOut}</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal visible={form !== ''} animationType={reduce ? 'none' : 'slide'} onRequestClose={closeForm} presentationStyle="fullScreen">
        <InsetsSafeAreaView edges={['top']} style={[styles.safe, {backgroundColor: Platform.OS === 'android' ? palette.hero : palette.panel}]}>
          <InsetsSafeAreaView edges={['left', 'right', 'bottom']} style={[styles.safe, {backgroundColor: palette.panel}]}>
          <StatusBar style={Platform.OS === 'android' || palette.isDark ? 'light' : 'dark'} />
          <View style={[styles.formHeader, isFa && styles.rtl, {borderColor: palette.line}]}>
          <Text style={[styles.sectionTitle, { color: palette.ink, flexShrink: 1 }]}>{form === 'server' ? t.addServer : form === 'forward' ? t.addForward : form === 'proxy' ? t.proxy : form === 'wireguard' ? 'WireGuard' : form === 'tunnel' ? (adminUi(language, 'ساخت تونل', 'Create tunnel')) : t.users}</Text><Button label={t.cancel} disabled={saving} onPress={closeForm} /></View>
        <KeyboardAvoidingView style={styles.keyboardPage} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView key={form + tunnelStep} style={styles.content} contentContainerStyle={styles.formBody} keyboardShouldPersistTaps="handled">
        {form === 'tunnel' && tunnelStep === 'type' && <><Text style={[styles.fieldLabel, isFa && styles.rtlText]}>{adminUi(language, '۱ از ۲: نوع تونل را انتخاب کنید', '1 of 2: Choose a tunnel type')}</Text>
        {([
          { title: adminUi(language, 'تونل‌های VPN', 'VPN tunnels'), options: [['wireguard', 'WireGuard'], ['openvpn', 'OpenVPN']] },
          { title: 'Backhaul', options: [['backhaul', 'Backhaul']] },
          { title: adminUi(language, 'تونل‌های بومی شبکه', 'Native network tunnels'), options: NATIVE_TUNNEL_TYPES.map(type => [type, type.toUpperCase()]) },
          { title: 'Pango · TUN', options: pangoOptions.filter(option => option.split(':')[1]?.toLowerCase() === 'tun').map(option => [option, option.split(':').slice(2).join(':')]) },
          { title: 'Pango · No-TUN', options: pangoOptions.filter(option => option.split(':')[1]?.toLowerCase() === 'no-tun').map(option => [option, option.split(':').slice(2).join(':')]) },
        ] as Array<{ title: string; options: string[][] }>).map(group => <View key={group.title} style={styles.tunnelTypeGroup}><Text style={styles.fieldLabel}>{group.title}</Text><View style={[styles.tunnelTypeGrid, isRtlLanguage(language) && styles.rtl]}>{group.options.map(([value, label]) => <Pressable accessibilityRole="button" accessibilityState={{ selected: tunnelTransport === value }} key={value} onPress={() => setTunnelTransport(value)} style={[styles.button, styles.tunnelTypeOption, pickStyle(tunnelTransport === value)]}><Text style={[styles.buttonText, pickInk(tunnelTransport === value)]}>{label}</Text></Pressable>)}</View></View>)}
        {!pangoOptions.length && <Text style={styles.muted}>{adminUi(language, 'گزینه‌های Pango از پنل دریافت نشد.', 'Pango options were not returned by the panel.')}</Text>}</>}
        {form === 'tunnel' && tunnelStep === 'details' && <Text style={[styles.fieldLabel, isFa && styles.rtlText]}>{adminUi(language, '۲ از ۲: تنظیمات تونل', '2 of 2: Tunnel settings')} · {tunnelTransport}</Text>}
        {form === 'tunnel' && tunnelStep === 'details' && tunnelTransport === 'backhaul' && <><Text style={[styles.fieldLabel, isFa && styles.rtlText]}>{adminUi(language, 'روش انتقال Backhaul', 'Backhaul carrier')}</Text><View style={[styles.actionRow, isFa && styles.rtl]}>{BACKHAUL_CARRIERS.map(carrier => <Pressable key={carrier} onPress={() => setFormValues(current => ({ ...current, backhaul_carrier: carrier }))} style={[styles.button, pickStyle((formValues.backhaul_carrier || 'tcp') === carrier)]}><Text style={[styles.buttonText, pickInk((formValues.backhaul_carrier || 'tcp') === carrier)]}>{carrier.toUpperCase()}</Text></Pressable>)}</View></>}
        {(form !== 'tunnel' || tunnelStep === 'details') && (form === 'server' ? [['id', t.id], ['host', t.host], ['user', t.user], ['ssh_password', t.sshPassword], ['location', t.location]] : form === 'forward' ? [['id', t.id], ['listen_ip', t.listenIp], ['listen_port', t.listenPort], ['backend_port', t.backendPort], ['tunnel_id', t.tunnelId], ['algorithm', t.algorithm]] : form === 'proxy' ? [['id', t.id], ['link', adminUi(language, 'لینک اشتراک', 'Subscription link')]] : form === 'account-password' ? [['password', t.password]] : form === 'account' ? [['name', t.username], ['password', t.password], ['role', adminUi(language, 'نقش (admin / operator / viewer)', 'Role (admin / operator / viewer)')]] : tunnelFields).map(([key, label]) => <View key={key} style={styles.field}><Text style={[styles.fieldLabel, isRtlLanguage(language) && styles.rtlText]}>{label}</Text><TextInput accessibilityLabel={label} secureTextEntry={key === 'ssh_password' || key === 'password' || key.endsWith('_key')} autoCapitalize="none" autoCorrect={false} keyboardType={key.endsWith('port') || key === 'mtu' || key === 'pool' || key.endsWith('_spi') || key === 'spi' ? 'number-pad' : 'default'} value={formValues[key] || ''} onChangeText={(value) => setFormValues((current) => ({ ...current, [key]: value }))} style={[styles.input, isRtlLanguage(language) && styles.rtlInput, (key==='link'||key==='host'||key.startsWith('host_')||key.endsWith('_ip')||key.endsWith('port')) && {fontFamily:'monospace',writingDirection:'ltr',textAlign:'left'}]} /></View>)}
        {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
        </ScrollView>
        <View style={[styles.formFooter, isFa && styles.rtl, {borderColor: palette.line}]}>
          {form === 'tunnel' && tunnelStep === 'type' ? <Button primary label={adminUi(language, 'ادامه به تنظیمات', 'Continue to settings')} onPress={() => setTunnelStep('details')} /> : <>
            <Button primary label={saving ? (adminUi(language, 'در حال ذخیره…', 'Saving…')) : t.create} disabled={saving} onPress={() => void submitForm()} />
            {form === 'tunnel' && <Button disabled={saving} label={adminUi(language, 'برگشت به نوع تونل', 'Back to tunnel type')} onPress={() => { setError(''); setTunnelStep('type'); }} />}
          </>}
        </View></KeyboardAvoidingView></InsetsSafeAreaView></InsetsSafeAreaView></Modal>
    </InsetsSafeAreaView>
    </ThemeContext.Provider>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    [avaFontFamily]:require('./assets/NotoSansArabic.ttf'),
    ...(Platform.OS !== 'android' ? {[kurdishFontFamily]:require('./assets/NotoSansArabic.ttf')} : {}),
  });
  const [language, setLanguage] = useState<AppLanguage>(defaultAppLanguage);
  const [languageReady,setLanguageReady] = useState(false);
  const changedLanguage = useRef(false);
  useEffect(() => { if (languageReady) NativeModules.AvaAppLanguage?.setLanguage(language); }, [language,languageReady]);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem('avatun.language.v1').then(value => {
      if (active && !changedLanguage.current && isAppLanguage(value)) setLanguage(value);
    }).catch(() => undefined).finally(() => { if (active) setLanguageReady(true); });
    return () => {active = false;};
  }, []);
  const selectLanguage = (next: AppLanguage) => {
    changedLanguage.current = true;
    setLanguage(next);
    void AsyncStorage.setItem('avatun.language.v1', next).catch(() => undefined);
  };
  const [mode, setMode] = useState<'admin' | 'client'>('client');
  const [openOutages,setOpenOutages] = useState(false);
  useEffect(()=>{
    let live=true;
    let reading=false;
    const poll=async()=>{
      if(!live||reading||AppState.currentState!=='active') return;
      reading=true;
      try {
        if (await adminDevice?.takeAdminOutageTap?.() && live) {
          setOpenOutages(true); setMode('admin');
        }
      } catch {} finally {reading=false;}
    };
    void poll();
    const id=setInterval(()=>void poll(),750);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void poll();});
    return ()=>{live=false;clearInterval(id);sub.remove();};
  },[]);

  const settingsKey = 'avatun.appTheme.v1';
  const [{layoutTheme, colorScheme}, setTheme] = useState<{layoutTheme: LayoutTheme; colorScheme: ColorScheme}>({
    layoutTheme: defaultLayoutTheme,
    colorScheme: defaultColorScheme,
  });
  const changedTheme = useRef(false);
  useEffect(() => {
    let active = true;
    void AsyncStorage.multiGet([settingsKey, 'avatun.layoutTheme']).then((rows) => {
      if (!active || changedTheme.current) return;
      const [[, saved], [, legacy]] = rows;
      setTheme(resolveStoredTheme(saved, legacy));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const selectTheme = (nextLayout: LayoutTheme, nextColor: ColorScheme) => {
    changedTheme.current = true;
    const next = {layoutTheme: nextLayout, colorScheme: nextColor};
    setTheme(next);
    void AsyncStorage.setItem(settingsKey, JSON.stringify(next)).catch(() => undefined);
  };
  if (!languageReady || !fontsLoaded && !fontError) return <View style={styles.safe} />;
  const showAdmin=mode==='admin';
  return <AvaTypography.Provider value={language}><SafeAreaProvider><XraySettingsProvider>
    <View style={{flex:1,display:showAdmin?'none':'flex'}} importantForAccessibility={showAdmin?'no-hide-descendants':'auto'}>
      <VpnWorkspace visible={!showAdmin} onOpenManager={() => setMode('admin')} layoutTheme={layoutTheme} colorScheme={colorScheme} onSelectTheme={selectTheme} language={language} onSelectLanguage={selectLanguage} />
    </View>
    {showAdmin && <AppContent onExitMode={() => {setMode('client');setOpenOutages(false);}} openOutages={openOutages} onOutagesOpened={() => setOpenOutages(false)} layoutTheme={layoutTheme} colorScheme={colorScheme} onSelectTheme={selectTheme} language={language} onSelectLanguage={selectLanguage} />}
    <AvaPromotion enabled={!showAdmin} language={language} palette={getLayoutTokens(layoutTheme,colorScheme)} />
  </XraySettingsProvider></SafeAreaProvider></AvaTypography.Provider>;

}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#07100f' },
  header: {paddingHorizontal:16,paddingVertical:12,borderBottomWidth:StyleSheet.hairlineWidth,gap:8},
  headerTop: {direction:'ltr',flexDirection:'row',alignItems:'center',gap:12},
  headerMeta: {direction:'ltr',flexDirection:'row',alignItems:'center',gap:8,borderRadius:12,paddingHorizontal:12,paddingVertical:6},
  headerHost: {flex:1,minWidth:0,fontFamily:'sans-serif',fontSize:12,writingDirection:'ltr'},
  headerMetaLabel: {fontSize:12,fontWeight:'600',flexShrink:1},
  headerMetaVersion: {fontSize:11.5,fontFamily:'sans-serif',flexShrink:0},
  rtl: { flexDirection: 'row-reverse' },
  headerBrand: { direction: 'ltr', flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerActions: { direction: 'ltr', flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoTile: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#103d3c', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#1f7770' },
  logoLetter: { color: '#75f0d0', fontSize: 18, fontWeight: '700' },
  brand: { color: '#1b201d', fontSize: 18, lineHeight: 24, fontWeight: '600' },
  muted: { color: '#687b80', fontSize: 12.5, lineHeight: 19, marginTop: 4 },
  langButton: { minWidth: 48, minHeight: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: '#2c3d4c', backgroundColor: '#101d28' },
  langText: { color: '#d8e6ee', fontWeight: '600', fontSize: 13 },
  themeButton: { minWidth: 54, height: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1 },
  themeButtonText: { fontWeight: '600', fontSize: 12 },
  formHeader: {direction: 'ltr', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth},
  formBody: {padding: 16, paddingBottom: 28},
  formFooter: {direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 16, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'center'},
  usageGrid: { direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, marginBottom: 16 },
  usageTile: {width: '48.5%', minHeight: 100, padding: 12, borderWidth: 1},
  fullTile: {width: '100%'},
  usageValue: {color: '#1b201d', fontSize: 20, lineHeight: 26, fontWeight: '600', fontVariant: ['tabular-nums']},
  content: { flex: 1 }, keyboardPage: { flex: 1 }, contentInner: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  authPage: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20, paddingTop: 28, paddingBottom: 32 },
  authIntro: { marginBottom: 24 },
  authIntroRtl: { alignItems: 'flex-end' },
  eyebrow: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingHorizontal: 12, backgroundColor: '#102d2c', borderRadius: 10, marginBottom: 16 },
  eyebrowRtl: { alignSelf: 'flex-end', flexDirection: 'row-reverse' },
  eyebrowDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#51d8b2' },
  eyebrowText: { color: '#73e5c4', fontSize: 12, lineHeight: 18, fontWeight: '600' },
  hero: { color: '#1b201d', fontSize: 26, fontWeight: '600', lineHeight: 36, marginBottom: 8 },
  authSubtitle: { color: '#687b80', fontSize: 14, lineHeight: 23 },
  authCard: { backgroundColor: '#f5f4ed', borderColor: '#d3d4ca', borderWidth: 1, borderRadius: 18, padding: 20, overflow: 'hidden' },
  lightCardElevation: { shadowColor: '#000000', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  glassHighlight: { position: 'absolute', top: 0, left: 0, right: 0, height: 1 },
  secureNote: { color: '#738594', fontSize: 12.5, lineHeight: 20, textAlign: 'center', marginTop: 20, paddingHorizontal: 16 },
  rtlText: { textAlign: 'right', writingDirection: 'rtl' },
  rtlInput: { textAlign: 'right', writingDirection: 'rtl' },
  sectionTitle: { color: '#1b201d', fontSize: 17, lineHeight: 26, fontWeight: '600', marginVertical: 12 },
  sectionHeader: { direction: 'ltr', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  overviewHero: { minHeight: 136, padding: 20, borderRadius: 18, backgroundColor: '#1d2523', borderWidth: 1, borderColor: '#28515b', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  heroDescription: { color: '#adc5c9', fontSize: 13, lineHeight: 20, marginTop: 8 },
  overviewCopy: { flex: 1 },
  overviewEyebrow: { color: '#7ca7b1', fontSize: 12, lineHeight: 18, fontWeight: '600', marginBottom: 6 },
  overviewTitle: { color: '#f1f7f8', fontSize: 20, lineHeight: 28, fontWeight: '600' },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10 },
  statusPillOk: { backgroundColor: '#123d36' }, statusPillIdle: { backgroundColor: '#2b3035' },
  statusDot: { width: 6, height: 6, borderRadius: 3 }, statusDotOk: { backgroundColor: '#5ee0b6' }, statusDotIdle: { backgroundColor: '#9eabb3' },
  statusPillText: { fontSize: 12, fontWeight: '600' }, statusPillTextOk: { color: '#8aefd0' }, statusPillTextIdle: { color: '#c5cdd2' },
  metrics: { direction: 'ltr', flexDirection: 'row', gap: 12 },
  metricsCompact: { flexDirection: 'column', gap: 0 },
  metricCaption: { color: '#9bb0bd', fontSize: 12, lineHeight: 18, fontWeight: '500', marginBottom: 6 },
  metricValue: { color: '#1b201d', fontSize: 24, lineHeight: 30, fontWeight: '600', fontVariant: ['tabular-nums'] }, green: { color: '#65e0bb' },
  metricFoot: { color: '#748897', fontSize: 12, lineHeight: 17, marginTop: 4, fontVariant: ['tabular-nums'] },
  card: { backgroundColor: '#f5f4ed', borderColor: '#d3d4ca', borderWidth: 1, borderRadius: 18, padding: 16, marginBottom: 12, flex: 1, overflow: 'hidden' },
  row: { direction: 'ltr', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, grow: { flex: 1 },
  rowTitle: { color: '#1b201d', fontSize: 15, lineHeight: 22, fontWeight: '600' },
  actionRow: { direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  forwardActions: { direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 12, marginTop: 16, alignItems: 'stretch' },
  forwardActionButton: { minWidth: 112, minHeight: 48, marginTop: 0, flexGrow: 1, flexShrink: 0 },
  button: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: '#344b5a', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', marginTop: 8, backgroundColor: '#e8eee9' },
  buttonPressed: { opacity: 0.78 },
  buttonText: { color: '#25443d', fontWeight: '600', fontSize: 13.5, flexShrink: 1, textAlign: 'center' },
  quietButton: { backgroundColor: 'transparent', borderColor: 'transparent' },
  dangerButton: { borderColor: '#74444a', backgroundColor: '#29191e' }, dangerText: { color: '#ff9b9b' },
  field: { marginBottom: 16 }, fieldLabel: { color: '#444b46', fontSize: 13, lineHeight: 20, fontWeight: '600', marginBottom: 8 },
  input: { minHeight: 50, color: '#1b201d', backgroundColor: '#ffffff', borderRadius: 14, borderWidth: 1, borderColor: '#c3c9c4', paddingHorizontal: 14, fontSize: 15 },
  inputFocused: { borderColor: '#4ecbb0', backgroundColor: '#0c181f' },
  primaryButton: { minHeight: 50, backgroundColor: '#12a999', borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 8, marginBottom: 4 },
  disabledButton: { opacity: 0.65 },
  primaryText: { color: '#ffffff', fontWeight: '600', fontSize: 15 },
  error: { color: '#ff9696', marginVertical: 8, lineHeight: 21 }, errorBanner: { backgroundColor: '#3e2025', color: '#ffb1b1', padding: 12 },
  spinner: { marginVertical: 8 },
  networkTabs: {direction:'ltr',flexDirection:'row',gap:4,padding:4,marginBottom:16,borderWidth:1},
  networkTab: {flex:1,minHeight:44,alignItems:'center',justifyContent:'center',paddingHorizontal:8},
  bottomNav: {direction: 'ltr', flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, paddingHorizontal: 8},
  bottomNavItem: {flex: 1, minHeight: 60, paddingHorizontal: 4, paddingBottom: 4, alignItems: 'center', justifyContent: 'center', gap: 4},
  bottomNavIcon: {width: 56, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center'},
  bottomNavLabel: {fontSize: 12, lineHeight: 16, textAlign: 'center', fontWeight: '500'},
  bottomNavLabelActive: {fontWeight: '600'},
  moreOverlay: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.44)'},
  moreSheet: {borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: StyleSheet.hairlineWidth, maxHeight: '85%', paddingHorizontal: 16, paddingTop: 12},
  moreHandle: {width: 32, height: 4, borderRadius: 2, alignSelf: 'center'},
  moreHeading: {direction: 'ltr', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 8},
  moreList: {paddingVertical: 8, gap: 4},
  moreRow: {direction: 'ltr', flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8},
  moreLabel: {flex: 1, fontSize: 15, lineHeight: 22, fontWeight: '500'},
  tabSelectedItem: { backgroundColor: '#1b201d' },
  tabSelected: { color: '#ffffff', fontWeight: '600' },
  modal: { position: 'absolute', left: 16, right: 16, top: 100, bottom: 20, backgroundColor: '#f5f4ed', borderWidth: 1, borderColor: '#354454', borderRadius: 18, padding: 18, elevation: 8 },
  meshMap: { backgroundColor: '#172421', padding: 16, marginBottom: 16, borderRadius: 18, borderWidth: 1 },
  tunnelTypeGroup: { marginTop: 12, marginBottom: 8 },
  tunnelTypeGrid: { direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'stretch' },
  tunnelTypeOption: { flexBasis: 132, flexGrow: 1, flexShrink: 1, maxWidth: '100%', minHeight: 44, justifyContent: 'center', marginTop: 0 },
  tunnelInfoRow: { direction: 'ltr', flexDirection: 'row', paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(128,128,128,0.22)' },
  usageRow: { direction: 'ltr', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(128,128,128,0.22)' },
  meshMapTitle: { color: '#edf5ee', fontSize: 16, lineHeight: 22, fontWeight: '600', marginBottom: 12 },
  meshNodes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  meshNode: { minWidth: 95, maxWidth: 150, padding: 10, borderWidth: 1, borderColor: '#3a6055', borderRadius: 8, backgroundColor: '#20322c', alignItems: 'center' },
  meshDot: { width: 8, height: 8, borderRadius: 4, marginBottom: 4 },
  meshNodeText: { color: '#edf5ee', textAlign: 'center' },
  meshNodeSub: { color: '#a8beb3', fontSize: 12 },
  meshLink: { color: '#c4d6ca', fontSize: 12, marginTop: 8, textAlign: 'center' },
  resourceGrid: { direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12 },
  resourceCell: { width: '47%', flexGrow: 1 },
  resourceHeading: { direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, justifyContent: 'space-between', alignItems: 'baseline' },
  resourceTrack: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#dcdfd6', marginTop: 4 },
  resourceFill: { height: 6, borderRadius: 3, backgroundColor: '#688d78' },
  resourceNetwork: { backgroundColor: '#eeeee7', padding: 12, marginTop: 14, marginBottom: 6 },
  stateBlock: { alignItems: 'center', borderWidth: 1, borderColor: 'rgba(128,128,128,0.22)', borderRadius: 16, padding: 16, marginBottom: 12, gap: 8 },
  stateTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600', textAlign: 'center' },
  stateDetail: { fontSize: 13, lineHeight: 20, textAlign: 'center' },
});

type NavKey = Tab | 'more' | 'check' | 'signOut';
const navigationPaths: Record<NavKey, string> = {
  overview: 'M3 11 12 3l9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  tunnels: 'm8 15 8-8M14 5l1-1a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0m-1 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0',
  servers: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h1m-1 10h1',
  more: 'M4 6h16M4 12h16M4 18h16',
  usage: 'M4 4v16h16M8 16v-4m4 4V8m4 8V5',
  mesh: 'm5 7 7 11 7-11H5z M3 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m14 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0m-7 11a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  forwards: 'M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4',
  proxy: 'M8 6h8v6H8zM3 16h6v4H3z m12 0h6v4h-6zM12 12v2m-6 2v-2h12v2',
  outages: 'M6 17h12l-1.5-2.5V10a4.5 4.5 0 0 0-9 0v4.5zM10 20h4',
  users: 'M4 20v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2M10.5 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8m8 10a4 4 0 0 1 2.5 4v2',
  settings: 'M4 7h16M4 17h16m-11-3v6m6-16v6',
  check: 'm5 12 5 5 9-9',
  signOut: 'M11 4H5v16h6M10 12h10m-4-4 4 4-4 4',
};
function NavigationIcon({name, color}: {name: NavKey; color: string}) {
  return <Svg width={22} height={22} viewBox="0 0 24 24" accessible={false}><Path d={navigationPaths[name]} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
}

type FieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'url' | 'number-pad';
  rtl?: boolean;
  ltrValue?: boolean;
  onSubmit?: () => void;
};

function Field({ label, value, onChangeText, secureTextEntry = false, keyboardType = 'default', rtl = false, ltrValue = false, onSubmit }: FieldProps) {
  const palette = React.useContext(ThemeContext);
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: palette.ink }, rtl && styles.rtlText]}>{label}</Text>
      <TextInput
        value={value}
        accessibilityLabel={label}
        returnKeyType={onSubmit ? 'go' : undefined}
        onSubmitEditing={onSubmit}
        onChangeText={onChangeText}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholderTextColor={palette.muted}
        style={[styles.input, { color: palette.ink, backgroundColor: palette.field, borderColor: focused ? palette.accent : palette.line }, rtl && !ltrValue && styles.rtlInput, ltrValue && {writingDirection:'ltr', textAlign:'left', fontFamily:'monospace'}]}
      />
    </View>
  );
}

type HeaderProps = { language: Language; baseUrl: string; panelLabel: string; brandSubtitle: string; runtimeVersion?: string; palette: ActiveLayoutPalette; onOpenSettings: () => void; onSwitchMode: () => void; onToggleLanguage: () => void };

function AppHeader({ language, baseUrl, panelLabel, brandSubtitle, runtimeVersion, palette, onOpenSettings, onSwitchMode, onToggleLanguage }: HeaderProps) {
  const {width,fontScale}=useWindowDimensions();
  const compact=width < 380 || fontScale > 1.25;
  const rtl=isRtlLanguage(language);
  const settingsLabel=adminUi(language,'تنظیمات','Settings');
  const alignment={textAlign:rtl?'right' as const:'left' as const};
  const host=baseUrl.replace(/^https:\/\//i,'');
  return <View style={[styles.header,{backgroundColor:palette.isGlass&&palette.glass?palette.glass.nav:palette.nav,borderBottomColor:palette.isGlass&&palette.glass?palette.glass.border:palette.line}]}>
    <View style={[styles.headerTop,rtl&&styles.rtl]}>
      <View style={[styles.headerBrand,rtl&&styles.rtl]}>
        <Image source={require('./assets/avatun-logo.png')} accessible={false} style={{width:32,height:32,borderRadius:9}} />
        <View style={styles.grow}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.75} style={[styles.brand,alignment,{color:palette.ink}]}>AvaRoute</Text>
          {!baseUrl&&!compact&&<Text numberOfLines={1} style={[styles.muted,alignment,{color:palette.muted}]}>{brandSubtitle}</Text>}
        </View>
      </View>
      <View style={[styles.headerActions,rtl&&styles.rtl]}>
        <HeaderControl label="VPN" palette={palette} accessibilityLabel={adminUi(language,'رفتن به کلاینت VPN','Switch to VPN client')} onPress={onSwitchMode}/>
        <HeaderControl label={settingsLabel} icon="settings" iconOnly={compact} rtl={rtl} palette={palette}
          accessibilityLabel={adminUi(language,'تنظیمات برنامه','App settings')} onPress={onOpenSettings}/>
        {!compact&&<HeaderControl label={adminUi(language,'زبان','Language')} icon="language" iconOnly palette={palette} onPress={onToggleLanguage}/>}
      </View>
    </View>
    {!!baseUrl&&<View style={[styles.headerMeta,rtl&&styles.rtl,{backgroundColor:palette.panelAlt}]}>
      <Text style={[styles.headerMetaLabel,{color:palette.muted},alignment]}>{panelLabel}</Text>
      <Text numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={baseUrl} style={[styles.headerHost,alignment,{color:palette.ink}]}>{host}</Text>
      {!!runtimeVersion&&!compact&&<Text numberOfLines={1} style={[styles.headerMetaVersion,{color:palette.muted}]}>{runtimeVersion}</Text>}
    </View>}
  </View>;
}

type AuthIntroProps = { eyebrow: string; title: string; subtitle: string; rtl?: boolean };

function AuthIntro({ eyebrow, title, subtitle, rtl = false }: AuthIntroProps) {
  const palette = React.useContext(ThemeContext);
  return (
    <View style={[styles.authIntro, rtl && styles.authIntroRtl]}>
      <View style={[styles.eyebrow, { backgroundColor: palette.accentSoft }, rtl && styles.eyebrowRtl]}><View style={[styles.eyebrowDot, { backgroundColor: palette.accent }]} /><Text style={[styles.eyebrowText, { color: palette.accent }]}>{eyebrow}</Text></View>
      <Text style={[styles.hero, { color: palette.ink }, rtl && styles.rtlText]}>{title}</Text>
      <Text style={[styles.authSubtitle, { color: palette.muted }, rtl && styles.rtlText]}>{subtitle}</Text>
    </View>
  );
}

type ButtonProps = { label: string; onPress: () => void; danger?: boolean; primary?: boolean; quiet?: boolean; buttonStyle?: any; disabled?: boolean };

function Button({ label, onPress, danger = false, primary = false, quiet = false, buttonStyle, disabled = false }: ButtonProps) {
  const palette = React.useContext(ThemeContext);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={({pressed}) => [primary ? styles.primaryButton : styles.button, { borderRadius: palette.controlRadius }, primary && { backgroundColor: palette.accent, borderColor: palette.accent }, !primary && !danger && { backgroundColor: palette.panelAlt, borderColor: palette.line }, danger && { borderColor: palette.danger, backgroundColor: palette.dangerSoft }, quiet && styles.quietButton, buttonStyle, pressed && !disabled && styles.buttonPressed, disabled && styles.disabledButton]}>
      <Text style={[primary ? styles.primaryText : styles.buttonText, !primary && !danger && { color: palette.ink }, danger && { color: palette.danger }, primary && { color: palette.actionInk }]}>{label}</Text>
    </Pressable>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  const palette = React.useContext(ThemeContext);
  const surface = resolveCardSurface(palette, { translucent: palette.isGlass });
  return <View style={[styles.card, { backgroundColor: surface.backgroundColor, borderColor: surface.borderColor, borderRadius: palette.surfaceRadius }, !palette.isDark && styles.lightCardElevation]}>
    {!!surface.topHighlight && <View pointerEvents="none" style={[styles.glassHighlight, { backgroundColor: surface.topHighlight }]} />}
    {children}
  </View>;
}

function EmptyState({ title, detail, action, onAction }: { title: string; detail: string; action: string; onAction: () => void }) {
  const palette = React.useContext(ThemeContext);
  return <View style={[styles.stateBlock, { borderColor: palette.line, backgroundColor: palette.panelAlt }]}>
    <Text style={[styles.stateTitle, { color: palette.ink }]}>{title}</Text>
    <Text style={[styles.stateDetail, { color: palette.muted }]}>{detail}</Text>
    <Button label={action} onPress={onAction} />
  </View>;
}

function meshIconUri(node: Row, baseUrl: string) {
  const alias: Record<string, string> = {
    central: 'mesh-central.svg', 'mesh-central': 'mesh-central.svg', local: 'mesh-central.svg',
    iran: 'mesh-iran.svg', 'mesh-iran': 'mesh-iran.svg',
    abroad: 'mesh-abroad.svg', 'mesh-abroad': 'mesh-abroad.svg',
    proxy: 'mesh-proxy.svg', 'mesh-proxy': 'mesh-proxy.svg',
  };
  const data = node.icon && typeof node.icon === 'object' ? node.icon : {};
  const explicit = [node.icon_url, node.iconUrl, node.icon_uri, node.iconUri, node.icon_asset, node.iconAsset, node.asset_url, node.assetUrl, node.icon, data.url, data.uri, data.asset].find(value => typeof value === 'string' && value.trim());
  if (typeof explicit === 'string') {
    const value = explicit.trim();
    if (/^(https?:|data:)/i.test(value)) return value;
    if (value.startsWith('/')) return `${baseUrl.replace(/\/$/, '')}${value}`;
    const knownAsset = alias[value.toLowerCase()] || (value.toLowerCase().endsWith('.svg') ? value : null);
    if (knownAsset) return `${baseUrl.replace(/\/$/, '')}/assets/${knownAsset}`;
  }
  const type = String(node.icon_type || node.iconType || data.type || '').toLowerCase();
  const typedAsset = alias[type];
  if (typedAsset) return `${baseUrl.replace(/\/$/, '')}/assets/${typedAsset}`;
  // Match the panel's default server icon selection when the API has no icon field.
  const fallback = node.id === 'local' ? 'mesh-central.svg'
    : node.proxy_server_id || node.proxy_line_id || node.proxied ? 'mesh-proxy.svg'
      : String(node.location || '').toLowerCase() === 'iran' ? 'mesh-iran.svg' : 'mesh-abroad.svg';
  return `${baseUrl.replace(/\/$/, '')}/assets/${fallback}`;
}

function MeshNodeIcon({ node, baseUrl }: { node: Row; baseUrl: string }) {
  const palette = React.useContext(ThemeContext);
  const uri = meshIconUri(node, baseUrl);
  const [failedUri, setFailedUri] = useState('');
  return failedUri === uri
    ? <View accessibilityLabel={String(node.name || node.id)} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: palette.accentSoft, borderColor: palette.accent, borderWidth: 1 }} />
    : <SvgUri uri={uri} width={38} height={38} onError={() => setFailedUri(uri)} />;
}

function MeshMap({ nodes, links, positions: savedPositions, baseUrl, title, selectedId, onSelect }: { nodes: Row[]; links: Row[]; positions: Record<string, { x: number; y: number }>; baseUrl: string; title: string; selectedId: string; onSelect: (id: string) => void }) {
  const palette = React.useContext(ThemeContext);
  const [width, setWidth] = useState(280);
  const saved = nodes.map(node => savedPositions[String(node.id)]).filter((point): point is { x: number; y: number } => !!point && Number.isFinite(point.x) && Number.isFinite(point.y));
  const minX = Math.min(...saved.map(p => p.x), 0), maxX = Math.max(...saved.map(p => p.x), 1);
  const minY = Math.min(...saved.map(p => p.y), 0), maxY = Math.max(...saved.map(p => p.y), 1);
  const usableWidth = Math.max(1, width - 72);
  const height = Math.max(220, Math.min(640, (maxY - minY) / Math.max(1, maxX - minX) * usableWidth + 72));
  const positions = new Map(nodes.flatMap(node => {
    const point = savedPositions[String(node.id)];
    return point ? [[String(node.id), { x: 36 + (point.x - minX) / Math.max(1, maxX - minX) * usableWidth, y: 36 + (point.y - minY) / Math.max(1, maxY - minY) * Math.max(1, height - 72) }] as const] : [];
  }));
  return <View style={[styles.meshMap, { backgroundColor: palette.map, borderColor: palette.mapLine, borderRadius: palette.surfaceRadius }]}><Text style={[styles.meshMapTitle, { color: palette.mapInk }]}>{title}</Text>
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={{ height, position: 'relative' }}>
      {links.map((link, index) => {
        const a = positions.get(String(link.a)); const b = positions.get(String(link.b));
        if (!a || !b) return null;
        const dx = b.x - a.x; const dy = b.y - a.y; const length = Math.sqrt(dx * dx + dy * dy);
        return <View key={String(link.id || index)} style={{ position: 'absolute', left: (a.x + b.x - length) / 2, top: (a.y + b.y) / 2, width: length, height: link.active ? 2 : 1, backgroundColor: link.active ? palette.mapAccent : palette.mapLine, transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }] }} />;
      })}
      {nodes.map(node => { const p = positions.get(String(node.id)); if (!p) return null; const selected = String(node.id) === selectedId; return <Pressable key={String(node.id)} accessibilityRole="button" accessibilityLabel={`${node.name || node.id}, ${node.mesh_ip || ''}`} accessibilityState={{ selected }} onPress={() => onSelect(String(node.id))} style={{ position: 'absolute', width: 116, left: p.x - 58, top: p.y - 24, alignItems: 'center', padding: 4, borderRadius: 8, borderWidth: selected ? 2 : 0, borderColor: palette.mapAccent }}><MeshNodeIcon node={node} baseUrl={baseUrl} /><Text numberOfLines={1} style={[styles.meshNodeText, { color: palette.mapInk, maxWidth: 116 }]}>{node.name || node.id}</Text><Text style={[styles.meshNodeSub, { color: palette.mapMuted }]}>{node.mesh_ip || '—'}</Text></Pressable>; })}
    </View>
  </View>;
}
