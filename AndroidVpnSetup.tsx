import {isRtlLanguage, type AppLanguage} from './AppLanguage';
import {componentText, type ComponentLabel} from './ComponentTranslations';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, NativeModules, PermissionsAndroid, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {ControlLabel,Text} from './AvaText';
import { getLayoutTokens, type ColorScheme, type LayoutTheme } from './AvaTheme';

type SetupState = {notifications: boolean; batteryExempt: boolean; backgroundRestricted: boolean};
const bridge = NativeModules.AvaAndroidSetup as undefined | {
  status(): Promise<SetupState>;
  openSettings(kind: 'battery' | 'notifications'): Promise<boolean>;
};

export default function AndroidVpnSetup({theme, colorScheme, compact = false, language = 'fa'}: {theme: LayoutTheme; colorScheme?: ColorScheme; compact?: boolean; language?:AppLanguage}) {
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);
  const textDirection = {textAlign:rtl?'right' as const:'left' as const, writingDirection:rtl?'rtl' as const:'ltr' as const};

  const palette = getLayoutTokens(theme, colorScheme);
  const [settings, setSettings] = useState<SetupState | null>(null);
  const [working, setWorking] = useState(false);
  const [expanded, setExpanded] = useState(!compact);
  const [message, setMessage] = useState('');
  const live = useRef(false);
  const action = useRef(false);
  const refresh = async () => {
    try {
      const current = await bridge?.status();
      if (live.current && current) setSettings(current);
    } catch { /* The documented manual steps still work. */ }
  };
  useEffect(() => {
    live.current = true;
    if (!bridge) return () => { live.current = false; };
    void refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => { live.current = false; sub.remove(); };
  }, []);
  if (Platform.OS !== 'android' || !bridge || (settings?.notifications && settings.batteryExempt && !settings.backgroundRestricted)) return null;

  const open = async (kind: 'battery' | 'notifications') => {
    if (action.current) return;
    action.current = true;
    setWorking(true);
    setMessage('');
    try {
      if (kind === 'notifications' && Number(Platform.Version) >= 33) {
        const response = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (response === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) await bridge.openSettings(kind);
        if (response === PermissionsAndroid.RESULTS.DENIED) setMessage(t("اعلان فعال نشد. هر وقت خواستی دوباره امتحان کن."));
      } else {
        await bridge.openSettings(kind);
      }
    } catch {
      setMessage(t("از تنظیمات گوشی به برنامه‌ها ← avaTUN برو."));
    } finally {
      action.current = false;
      if (live.current) {
        setWorking(false);
        void refresh();
      }
    }
  };

  const button = (label: string, press: () => void) => <Pressable accessibilityRole="button"
    accessibilityState={{disabled: working}} disabled={working} onPress={press}
    style={({pressed})=>[styles.button, {backgroundColor: palette.panelAlt, borderColor: palette.line, borderRadius: palette.controlRadius}, pressed && !working && styles.pressed, working && styles.faded]}>
    <ControlLabel style={{color:palette.ink,fontWeight:'600'}}>{label}</ControlLabel>
  </Pressable>;
  if (!expanded) return <Pressable accessibilityRole="button" accessibilityState={{expanded: false}}
    onPress={() => setExpanded(true)}
    style={({pressed})=>[styles.disclosure, {flexDirection: rtl ? 'row-reverse' : 'row', backgroundColor: palette.panel, borderColor: palette.line, borderRadius: palette.surfaceRadius}, pressed && styles.pressed]}>
    <Text style={[styles.title, textDirection, {color: palette.ink, flex: 1}]}>{t("تنظیم اعلان و باتری")}</Text>
    <Svg accessible={false} width={16} height={16} viewBox="0 0 24 24">
      <Path d="m6 9 6 6 6-6" fill="none" stroke={palette.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/>
    </Svg>
  </Pressable>;
  return <View style={[styles.card, {backgroundColor: palette.panel, borderColor: palette.line, borderRadius: palette.surfaceRadius}]}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded: true}} onPress={() => compact && setExpanded(false)} disabled={!compact}
      style={[styles.cardHeader, {flexDirection: rtl ? 'row-reverse' : 'row'}]}>
      <Text accessibilityRole="header" style={[styles.title,textDirection, {color: palette.ink, flex: 1}]}>{t("آماده‌سازی VPN اندروید")}</Text>
      {compact && <Svg accessible={false} width={16} height={16} viewBox="0 0 24 24">
        <Path d="m6 15 6-6 6 6" fill="none" stroke={palette.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/>
      </Svg>}
    </Pressable>
    {!settings?.notifications && <>
      <Text style={[styles.note,textDirection, {color: palette.muted}]}>{t("اجازهٔ اعلان را بده تا وضعیت VPN را در نوار اعلان ببینی.")}</Text>
      {button(t("فعال کردن اعلان"), () => void open('notifications'))}
    </>}
    {(!settings?.batteryExempt || settings.backgroundRestricted) && <>
      <Text style={[styles.note,textDirection, {color: palette.muted}]}>{t("در اطلاعات برنامه ← باتری، «اجرای پس‌زمینه» (Run in background / Allow background usage) را روشن کن و حالت باتری را روی «بدون محدودیت» (Unrestricted) بگذار.")}</Text>
      {settings?.backgroundRestricted && <View style={[styles.errorBanner,{backgroundColor:palette.dangerSoft,borderColor:palette.danger,borderRadius:palette.controlRadius}]}>
        <Text accessibilityLiveRegion="polite" style={[styles.note,textDirection, {color: palette.danger}]}>{t("اندروید الان اجرای برنامه در پس‌زمینه را محدود کرده.")}</Text>
      </View>}
      {button(t("تنظیم باتری و اجرای پس‌زمینه"), () => void open('battery'))}
    </>}
    {!!message && <View style={[styles.errorBanner,{backgroundColor:palette.dangerSoft,borderColor:palette.danger,borderRadius:palette.controlRadius}]}>
      <Text accessibilityLiveRegion="polite" style={[styles.note,textDirection, {color: palette.danger}]}>{message}</Text>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  card: {borderWidth: 1, padding: 16, gap: 12},
  cardHeader: {direction: 'ltr', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  disclosure: {direction: 'ltr', borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, alignItems: 'center', justifyContent: 'space-between', gap: 8},
  title: {fontSize: 15, lineHeight: 22, fontWeight: '600', textAlign: 'right'},
  note: {fontSize: 13, lineHeight: 21, textAlign: 'right'},
  button: {minHeight: 44, padding: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center'},
  errorBanner: {paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1},
  pressed: {opacity: 0.78},
  faded: {opacity: 0.6},
});
