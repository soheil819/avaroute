import {isRtlLanguage, type AppLanguage} from './AppLanguage';
import {componentText, type ComponentLabel} from './ComponentTranslations';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, NativeModules, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {Text, TextInput} from './AvaText';
import {useReduceMotion} from './AvaConnectionOrb';
import { getLayoutTokens, type ColorScheme, type LayoutTheme } from './AvaTheme';

export type AnyConnectSavedMetadata = {server: string; username: string};

type Props = {
  visible: boolean;
  onClose: () => void;
  onSaved: (metadata: AnyConnectSavedMetadata) => void;
  layoutTheme: LayoutTheme;
  colorScheme?: ColorScheme;
  language?:AppLanguage;
};

const native = NativeModules.AvaAnyConnect as undefined | {
  remembered(): Promise<AnyConnectSavedMetadata | null>;
  editRemembered(originalServer: string, originalUser: string, server: string, user: string,
    password: string | null): Promise<AnyConnectSavedMetadata>;
};


export default function AnyConnectEditor(props: Props) {
  // Unmount the form on close so a typed password never survives reopening.
  return props.visible ? <EditorForm {...props} /> : null;
}

function EditorForm({onClose, onSaved, layoutTheme, colorScheme, language='fa'}: Props) {
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);

  const errors: Record<string, string> = {
    E_OC_INPUT: t("آدرس HTTPS، نام کاربری یا گذرواژه معتبر نیست."),
    E_OC_SAVED_PASSWORD: t("برای تغییر آدرس یا نام کاربری، گذرواژهٔ جدید رو وارد کن."),
    E_OC_SAVED_MISMATCH: t("اطلاعات ذخیره‌شده عوض شده یا پاک شده. دوباره ویرایش رو باز کن."),
    E_OC_SAVED_ACCESS: t("خواندن یا ذخیرهٔ امن اطلاعات ممکن نشد."),
  };
  const palette = getLayoutTokens(layoutTheme, colorScheme);
  const [original, setOriginal] = useState<AnyConnectSavedMetadata | null>(null);
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [focusedField, setFocusedField] = useState<'server'|'username'|'password'|null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const load = async () => {
      try {
        const metadata = await native?.remembered();
        if (!metadata) throw new Error('Missing remembered profile');
        if (mounted.current) {
          setOriginal(metadata);
          setServer(metadata.server);
          setUsername(metadata.username);
        }
      } catch {
        if (mounted.current) setError(t("اتصال ذخیره‌شده‌ای برای ویرایش پیدا نشد."));
      } finally { if (mounted.current) setLoading(false); }
    };
    void load();
    return () => { mounted.current = false; };
  }, [language]);

  const close = () => {
    if (busy.current) return;
    Keyboard.dismiss();
    setPassword('');
    onClose();
  };

  const save = async () => {
    if (!native || !original || busy.current) return;
    if (!server.trim() || !username.trim()) { setError(errors.E_OC_INPUT); return; }
    busy.current = true;
    setSaving(true);
    setError('');
    Keyboard.dismiss();
    try {
      const row = await native.editRemembered(original.server, original.username,
        server.trim(), username.trim(), password.length ? password : null);
      if (mounted.current) {
        setPassword('');
        onSaved(row);
        onClose();
      }
    } catch (err) {
      if (mounted.current) setError(errors[(err as {code?: string})?.code || ''] || errors.E_OC_SAVED_ACCESS);
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  const reduce = useReduceMotion();
  const inputStyle = [styles.field, {backgroundColor: palette.field, color: palette.ink,
    borderColor: palette.line, borderRadius: palette.controlRadius}];
  const titleColor = {color: palette.ink};
  const textDirection = {textAlign:rtl?'right' as const:'left' as const, writingDirection:rtl?'rtl' as const:'ltr' as const};
  const descriptionColor = {color: palette.muted, textAlign: rtl ? 'right' as const : 'left' as const, writingDirection: rtl ? 'rtl' as const : 'ltr' as const};
  return <Modal visible transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={close}><KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <View style={[styles.card, {backgroundColor: palette.panel, borderColor: palette.line, borderRadius: palette.surfaceRadius}]}
      accessibilityViewIsModal>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, titleColor, textDirection]}>{t("ویرایش اتصال AnyConnect")}</Text>
        {loading && <ActivityIndicator color={palette.accent} />}
        {original && <>
          <Text style={[styles.label, descriptionColor]}>{t("آدرس HTTPS سرور")}</Text>
          <TextInput value={server} onChangeText={value => {setServer(value); setError('');}}
            accessibilityLabel={t("آدرس HTTPS سرور AnyConnect")} autoCapitalize="none" autoCorrect={false}
            importantForAutofill="no" textContentType="none" editable={!saving} maxLength={1024} keyboardType="url"
            onFocus={() => setFocusedField('server')} onBlur={() => setFocusedField(c => c === 'server' ? null : c)}
            style={[inputStyle,{borderColor:focusedField==='server'?palette.accent:palette.line,fontFamily:'monospace',textAlign:'left',writingDirection:'ltr'}]} />
          <Text style={[styles.label, descriptionColor]}>{t("نام کاربری")}</Text>
          <TextInput value={username} onChangeText={value => {setUsername(value); setError('');}}
            accessibilityLabel={t("نام کاربری AnyConnect")} autoCapitalize="none" autoCorrect={false}
            importantForAutofill="no" textContentType="none" editable={!saving} maxLength={256}
            onFocus={() => setFocusedField('username')} onBlur={() => setFocusedField(c => c === 'username' ? null : c)}
            style={[inputStyle,{borderColor:focusedField==='username'?palette.accent:palette.line}]} />
          <Text style={[styles.label, descriptionColor]}>{t("گذرواژهٔ جدید")}</Text>
          <TextInput value={password} onChangeText={value => {setPassword(value); setError('');}}
            accessibilityLabel={t("گذرواژهٔ جدید AnyConnect")} autoCapitalize="none" autoCorrect={false}
            secureTextEntry importantForAutofill="no" textContentType="none" editable={!saving} maxLength={1024}
            onFocus={() => setFocusedField('password')} onBlur={() => setFocusedField(c => c === 'password' ? null : c)}
            style={[inputStyle,{borderColor:focusedField==='password'?palette.accent:palette.line}]} />
          <Text style={[styles.label, descriptionColor]}>{t("اگر آدرس و نام کاربری تغییر نکرده، می‌تونی گذرواژه رو خالی بذاری. با تغییر هر کدوم، گذرواژه رو دوباره وارد کن.")}</Text>
        </>}
        {!!error && <View style={[styles.errorBox,{backgroundColor:palette.dangerSoft,borderColor:palette.danger,borderRadius:palette.controlRadius}]}>
          <Text accessibilityLiveRegion="polite" style={[styles.label, textDirection, {color: palette.danger}]}>{error}</Text>
        </View>}
        <View style={[styles.actions,{flexDirection:rtl?'row-reverse':'row'}]}>
          <Pressable onPress={close} disabled={saving} accessibilityRole="button"
            accessibilityState={{disabled: saving}} style={({pressed})=>[styles.action, {backgroundColor: palette.panelAlt, borderColor: palette.line, borderRadius: palette.controlRadius}, pressed && !saving && styles.pressed]}>
            <Text style={[titleColor, styles.bold]}>{t("انصراف")}</Text>
          </Pressable>
          <Pressable onPress={() => void save()} disabled={saving || !original} accessibilityRole="button"
            accessibilityState={{disabled: saving || !original}} style={({pressed})=>[styles.action, {borderColor: palette.accent,
              backgroundColor: palette.accent, borderRadius: palette.controlRadius}, pressed && !!original && !saving && styles.pressed, (!original || saving) && styles.dim]}>
            <Text style={[{color: palette.actionInk}, styles.bold]}>{saving ? t("در حال ذخیره…") : t("ذخیرهٔ تغییرات")}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  </KeyboardAvoidingView></Modal>;
}

const styles = StyleSheet.create({
  overlay: {flex: 1, backgroundColor: '#000a', padding: 16, justifyContent: 'center'},
  card: {borderWidth: 1, alignSelf: 'center', width: '100%', maxWidth: 500, maxHeight: '95%'},
  content: {padding: 20, gap: 12},
  title: {fontWeight: '600', fontSize: 19, lineHeight: 27, textAlign: 'right', marginBottom: 4},
  label: {textAlign: 'right', fontSize: 13.5, lineHeight: 21},
  field: {minHeight: 48, borderWidth: 1, paddingHorizontal: 12, textAlign: 'left'},
  actions: {direction: 'ltr', flexDirection: 'row', gap: 12, marginTop: 4},
  action: {flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderWidth: 1},
  errorBox: {borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10},
  pressed: {opacity: 0.78},
  dim: {opacity: 0.55},
  bold: {fontWeight: '600'},
});
