import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, NativeModules, Platform, Pressable, StyleSheet, View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {isRtlLanguage, ui, type AppLanguage} from './AppLanguage';
import {Text} from './AvaText';
import type {ActiveLayoutPalette, LayoutPalette} from './AvaTheme';

type Release = {version: string; canDownload: boolean; prepared: boolean};
type NativeUpdater = {
  check(manual: boolean): Promise<Release | null>;
  openReleasePage(): Promise<boolean>;
  download(): Promise<boolean>;
  installPrepared(): Promise<'opened' | 'permission_denied'>;
};
const updater: NativeUpdater | undefined = Platform.OS === 'android' ? NativeModules.AvaAppUpdates : undefined;
const skipKey = 'avaclient.update.dismissed.v1';
type Status = 'idle' | 'checking' | 'downloading' | 'ready' | 'available' | 'none' | 'permission' | 'opening' | 'opened' | 'error';

export function useAvaAppUpdates(visible: boolean) {
  const [release, setRelease] = useState<Release|null>(null);
  const [dismissed, setDismissed] = useState<string|null|undefined>(undefined);
  const [status, setStatus] = useState<Status>('idle');
  const [errorCode, setErrorCode] = useState('');
  const underway = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (updater) void AsyncStorage.getItem(skipKey).then(
      value => {if (mounted.current) setDismissed(value);},
      () => {if (mounted.current) setDismissed(null);},
    );
    return () => {mounted.current = false;};
  }, []);
  const rememberError = (err: unknown) => {
    setErrorCode((err as {code?: string})?.code || '');
    setStatus('error');
  };
  const check = useCallback(async (manual: boolean) => {
    if (!updater || underway.current) return;
    underway.current = true;
    if (manual) setStatus('checking');
    try {
      const result = await updater.check(manual);
      if (mounted.current) {
        setRelease(result);
        setStatus(current => result?.prepared ? (!manual && current === 'permission' ? current : 'ready') :
          result ? 'available' : manual ? 'none' : 'idle');
      }
    } catch (err) {
      if (manual && mounted.current) rememberError(err);
    } finally {underway.current = false;}
  }, []);
  useEffect(() => {
    if (!visible || !updater) return;
    let timer: ReturnType<typeof setTimeout>;
    const onActive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {if (AppState.currentState === 'active') void check(false);}, 1200);
    };
    onActive();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') onActive();
      else clearTimeout(timer);
    });
    return () => {clearTimeout(timer); sub.remove();};
  }, [check, visible]);

  const dismiss = () => {
    if (!release) return;
    setDismissed(release.version);
    void AsyncStorage.setItem(skipKey, release.version).catch(() => undefined);
  };
  // One explicit tap downloads, verifies, then opens the normal Android installer.
  // If the app is no longer foreground, retain the verified file for a later tap.
  const update = async () => {
    if (!updater || !release?.canDownload || underway.current) return;
    underway.current = true;
    setErrorCode('');
    let prepared = release.prepared;
    try {
      if (!prepared) {
        setStatus('downloading');
        if (!await updater.download()) throw {code:'E_NO_ASSET'};
        prepared = true;
        if (!mounted.current) return;
        setRelease(current => current ? {...current, prepared:true} : current);
        setStatus('ready');
      }
      if (!mounted.current || AppState.currentState !== 'active') return;
      setStatus('opening');
      const next = await updater.installPrepared();
      if (mounted.current) setStatus(next === 'opened' ? 'opened' : 'permission');
    } catch (err) {
      if (mounted.current) {
        // A background transition after verification is not a failed download.
        if (prepared && (err as {code?:string})?.code === 'E_INACTIVE') setStatus('ready');
        else rememberError(err);
      }
    } finally {underway.current = false;}
  };
  const openRelease = async () => {
    if (!updater) return;
    try { await updater.openReleasePage(); }
    catch (err) { if (mounted.current) rememberError(err); }
  };
  return {
    enabled: !!updater, release, status, errorCode, check, update, openRelease, dismiss,
    banner: !!release && dismissed !== undefined && dismissed !== release.version,
    busy: status === 'checking' || status === 'downloading' || status === 'opening',
  };
}

type UpdaterState = ReturnType<typeof useAvaAppUpdates>;
type DisplayProps = {updater: UpdaterState; palette: LayoutPalette | ActiveLayoutPalette; language: AppLanguage};

function Action({name, onPress, disabled, palette, primary=false}: {
  name:string; onPress:()=>void; disabled?:boolean; palette:LayoutPalette | ActiveLayoutPalette; primary?:boolean;
}) {
  const actionInk = 'actionInk' in palette ? palette.actionInk : '#ffffff';
  return <Pressable accessibilityRole="button" disabled={disabled}
    onPress={onPress} style={({pressed})=>[styles.action,{borderColor:primary?palette.accent:palette.line,
      backgroundColor:primary?palette.accent:pressed?palette.raised:palette.panelAlt,
      borderRadius:palette.controlRadius,opacity:disabled ? 0.5 : pressed ? 0.84 : 1}]}>
    <Text textBreakStrategy="simple" numberOfLines={1} style={{color:primary?actionInk:palette.ink,fontWeight:'600',fontSize:13,textAlign:'center'}}>{name}</Text>
  </Pressable>;
}

export function AvaAppUpdateBanner({updater,language,palette,onView}: DisplayProps & {onView:()=>void}) {
  if (!updater.banner || !updater.release) return null;
  const rtl = isRtlLanguage(language);
  const label = ui(language, 'نسخهٔ جدید آواروت موجود است', 'A new AvaRoute version is available');
  return <View style={styles.bannerWrap}><View style={[styles.banner,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
    <Text accessibilityLiveRegion="polite" style={[styles.text,{color:palette.ink},rtl&&styles.rtl]}>{label}</Text>
    <View style={[styles.row,rtl&&styles.rowRtl]}>
      <Action primary name={ui(language,'دیدن به‌روزرسانی','View update')} palette={palette} onPress={onView} />
      <Action name={ui(language,'بعداً','Not now')} palette={palette} onPress={updater.dismiss} />
    </View>
  </View></View>;
}

export function AvaAppUpdateSettings({updater,language,palette}: DisplayProps) {
  if (!updater.enabled) return null;
  const tr = (fa: string, en: string) => ui(language, fa, en);
  const rtl = isRtlLanguage(language);
  const v = updater.release?.version;
  const errors: Record<string,string> = {
    E_APK_DIGEST: tr('فایل با هش اعلام‌شده یکی نیست؛ نصب متوقف شد.', 'The APK did not match its published checksum. Installation stopped.'),
    E_APK_INVALID: tr('فایل مناسب این برنامه یا این دستگاه نیست.', 'The APK does not match this app or device.'),
    E_APK_SIGNER: tr('امضای APK با برنامهٔ نصب‌شده یکی نیست؛ نصب متوقف شد.', 'The APK signer differs from the installed app. Installation stopped.'),
    E_APK_VERSION: tr('نسخهٔ داخل APK جدیدتر و مطابق ریلیز نیست.', 'The APK version is not newer or does not match the release.'),
    E_STORAGE: tr('فضای کافی برای دانلود به‌روزرسانی وجود ندارد.', 'Not enough space to download the update.'),
    E_NO_ASSET: tr('فایل تأییدشده برای نصب آماده نیست.', 'No verified APK is ready to install.'),
    E_ACTION: tr('اندروید نتوانست این صفحه را باز کند.', 'Android could not open this screen.'),
  };
  const note: Partial<Record<Status,string>> = {
    checking: tr('در حال بررسی GitHub…', 'Checking GitHub…'),
    none: tr('نسخهٔ پایدار جدیدتری پیدا نشد.', 'No newer stable release was found.'),
    available: tr('پس از دانلود، در صورت نیاز مجوز نصب را از اندروید بده و نصب را تأیید کن. نصب اتصال فعال را قطع می‌کند.', 'After download, allow installation in Android if asked, then confirm. Updating interrupts an active connection.'),
    downloading: tr('در حال دانلود و بررسی فایل…', 'Downloading and verifying…'),
    ready: tr('فایل تأیید شد. نصب اتصال فعال آواروت را قطع می‌کند.', 'APK verified. Updating interrupts an active AvaRoute connection.'),
    permission: tr('مجوز نصب داده نشد. برای تلاش دوباره، «نصب به‌روزرسانی» را بزن.', 'Installation permission was not granted. Tap Install update to try again.'),
    opening: tr('در حال بررسی مجوز و باز کردن نصب‌کنندهٔ اندروید…', 'Checking permission and opening the Android installer…'),
    opened: tr('برای تکمیل نصب، تأیید اندروید لازم است.', 'Confirm in Android to finish installing.'),
    error: errors[updater.errorCode] || tr('فعلاً به‌روزرسانی در دسترس نیست؛ بعداً دوباره بررسی کن.', 'Could not check or download the update. Try again later.'),
  };
  return <View style={[styles.panel,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
    <Text accessibilityRole="header" style={[styles.text,{color:palette.ink},rtl&&styles.rtl]}>{tr('به‌روزرسانی برنامه','App updates')}</Text>
    {v ? <Text style={[styles.note,{color:palette.ink},rtl&&styles.rtl]}>{tr('نسخهٔ جدید','New version')}: {v}</Text> : null}
    {v && !updater.release?.canDownload ?
      <Text style={[styles.note,{color:palette.muted},rtl&&styles.rtl]}>{tr('APK قابل‌بررسی برای این دستگاه پیدا نشد. صفحهٔ ریلیز را ببین.', 'No verifiable APK for this device. See the release page.')}</Text> : null}
    {note[updater.status] ? <Text accessibilityLiveRegion="polite" style={[styles.note,{color:updater.status==='error'?palette.danger:palette.muted},rtl&&styles.rtl]}>{note[updater.status]}</Text> : null}
    <View style={[styles.row,rtl&&styles.rowRtl]}>
      {updater.release?.prepared ?
        <Action primary name={tr('نصب به‌روزرسانی','Install update')} palette={palette} disabled={updater.busy} onPress={()=>void updater.update()} /> :
        updater.release?.canDownload ?
        <Action primary name={tr('دانلود و نصب','Download & install')} palette={palette} disabled={updater.busy} onPress={()=>void updater.update()} /> : null}
      <Action primary={!updater.release?.prepared && !updater.release?.canDownload} name={tr('بررسی نسخهٔ جدید','Check for updates')} palette={palette} disabled={updater.busy} onPress={()=>void updater.check(true)} />
      <Action name={tr('صفحهٔ GitHub','GitHub releases')} palette={palette} disabled={updater.busy} onPress={()=>void updater.openRelease()} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  bannerWrap:{width:'100%',maxWidth:540,alignSelf:'center',paddingHorizontal:16,paddingTop:8},
  banner:{marginBottom:8,padding:12,borderWidth:1,gap:8},
  panel:{padding:16,borderWidth:1,gap:12},
  text:{fontSize:15,lineHeight:22,fontWeight:'600'},
  note:{fontSize:13.5,lineHeight:21},
  rtl:{textAlign:'right',writingDirection:'rtl'},
  row:{direction:'ltr',flexDirection:'row',flexWrap:'wrap',gap:8},
  rowRtl:{flexDirection:'row-reverse'},
  action:{borderWidth:1,paddingHorizontal:12,minHeight:44,justifyContent:'center',alignItems:'center'},
});
