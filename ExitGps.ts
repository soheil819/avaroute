import {useEffect, useRef, useState} from 'react';
import {Alert, AppState, NativeModules, Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const key = 'avaroute.exitGps.v1';
type Accuracy = 'on' | 'off' | 'unknown' | 'unsupported';
const api = NativeModules.AvaExitGps as {
  session(active: boolean): void;
  status(): Promise<string>;
  accuracyStatus(): Promise<Accuracy>;
  openAccuracy(): Promise<'direct' | 'location' | 'failed'>;
  settings(location: boolean): Promise<boolean>;
} | undefined;

export function gpsSession(connected: boolean, dns: boolean, engine: string | null | undefined,
  session: {engine: string; safe: boolean; id: number} | null) {
  return connected && !dns && engine && session?.engine === engine && session.safe ? session.id : null;
}

export function useExitGps(session: number | null, settingsOpen: boolean, fa: boolean) {
  const available = !!api && Platform.OS === 'android' && Number(Platform.Version) >= 30;
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('idle');
  const [saveError, setSaveError] = useState(false);
  const edited = useRef(false);
  const [accuracy, setAccuracy] = useState<Accuracy | null>(null);
  const promptOnEnable = useRef(false);
  const t = (a: string, b: string) => fa ? a : b;
  const guide = t('در تنظیمات مکان، «خدمات مکان» و بعد «دقت مکان» را باز کنید و «بهبود دقت مکان» را خاموش کنید.',
    'In Location settings, open Location services → Location Accuracy and turn off Improve Location Accuracy.');
  const openAccuracy = async () => {
    const result = await api!.openAccuracy().catch(() => 'failed');
    if (result === 'failed') Alert.alert(t('دقت مکان Google','Google Location Accuracy'), guide);
  };
  useEffect(() => {
    if (!available || !enabled || !settingsOpen) return;
    let live = true;
    let request = 0;
    const refresh = async () => {
      if (AppState.currentState !== 'active') return;
      const id = ++request;
      const value = await api!.accuracyStatus().catch(() => 'unknown' as const);
      if (!live || id !== request || AppState.currentState !== 'active') return;
      setAccuracy(value);
      if (promptOnEnable.current) {
        promptOnEnable.current = false;
        if (value === 'on') void openAccuracy();
      }
    };
    void refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
      else request++;
    });
    return () => { live = false; sub.remove(); };
  }, [available, enabled, settingsOpen, fa]);
  useEffect(() => {
    if (available) void AsyncStorage.getItem(key).then(value => {
      if (!edited.current) setEnabled(value === '1');
    }).catch(() => setSaveError(true));
  }, [available]);
  // Unmounting the UI does not end a VPN session. A fresh UI can have no
  // session ID while a native sync is still running from the previous host.
  const started = useRef<number | null>(null);
  useEffect(() => {
    if (!available || !enabled) return;
    if (session !== null) api!.session(true);
    else if (started.current !== null) api!.session(false);
    started.current = session;
  }, [available, enabled, session]);
  useEffect(() => {
    if (!enabled || !settingsOpen || !available) return;
    let live = true;
    const refresh = () => {
      if (AppState.currentState === 'active') void api!.status()
        .then(value => { if (live) setStatus(value); })
        .catch(() => { if (live) setStatus('error'); });
    };
    refresh();
    const timer = setInterval(refresh, 1500);
    const sub = AppState.addEventListener('change', refresh);
    return () => { live = false; clearInterval(timer); sub.remove(); };
  }, [settingsOpen, enabled, session, available]);

  const change = (value: boolean) => {
    edited.current = true;
    promptOnEnable.current = value;
    setAccuracy(null);
    if (!value && available) {
      started.current = null;
      api!.session(false);
    }
    setEnabled(value);
    setStatus('idle');
    setSaveError(false);
    void AsyncStorage.setItem(key, value ? '1' : '0').catch(() => setSaveError(true));
  };
  const messages: Record<string, string> = {
    permission: t('در گزینه‌های توسعه‌دهنده، «انتخاب برنامه مکان ساختگی» را باز کنید و آواروت را انتخاب کنید.',
      'In Developer options, open Select mock location app and choose AvaRoute.'),
    location: t('موقعیت مکانی گوشی را روشن کنید.', 'Turn on device location.'),
    active: t('GPS با خروجی VPN هماهنگ است.', 'GPS is synced to the VPN exit.'),
    looking: t('در حال دریافت موقعیت خروجی…', 'Looking up the VPN exit…'),
    error: t('دریافت یا تنظیم موقعیت ناموفق بود. دوباره تلاش می‌شود.', 'Could not sync GPS. Retrying automatically.'),
    foreground: t('برای شروع هماهنگی، آواروت را باز کنید.', 'Open AvaRoute to start GPS sync.'),
    fusedError: t('هماهنگی با سرویس مکان گوگل ناموفق بود. تلاش مجدد…', 'Google location sync failed. Retrying…'),
    cleanup: t('حذف موقعیت آزمایشی ناموفق بود. تنظیمات مکان ساختگی را بررسی کنید.', 'Could not clear mock GPS. Check mock location settings.'),
    waiting: t('در انتظار مسیر کامل VPN آواروت', 'Waiting for a full AvaRoute VPN route'),
    idle: t('در انتظار اتصال VPN از داخل آواروت', 'Waiting for a VPN connection from AvaRoute'),
  };
  const accuracyMessage = accuracy === 'off'
    ? t('دقت مکان Google خاموش است. این تنظیم برای همهٔ برنامه‌ها باقی می‌ماند.',
        'Google Location Accuracy is off. This setting stays off for all apps.')
    : accuracy === 'on'
      ? t('دقت مکان Google روشن است و ممکن است موقعیت واقعی را از طریق Wi-Fi نشان دهد. ',
          'Google Location Accuracy is on and may show your real location via Wi-Fi. ') + guide
      : t('وضعیت دقت مکان Google مشخص نیست. ', 'Google Location Accuracy status is unavailable. ') + guide;
  return {available, enabled, change, saveError, accuracy, accuracyMessage, openAccuracy,
    message: messages[status] ?? messages.idle,
    setup: status === 'permission' || status === 'location' || status === 'cleanup',
    open: () => api!.settings(status === 'location').catch(() => false),
  };
}
