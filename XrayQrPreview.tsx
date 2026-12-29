import {isRtlLanguage, type AppLanguage} from './AppLanguage';
import {componentText, type ComponentLabel} from './ComponentTranslations';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, NativeModules, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import {Text} from './AvaText';
import {useReduceMotion} from './AvaConnectionOrb';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, {Path, Rect} from 'react-native-svg';
import { getLayoutTokens, type ColorScheme, type LayoutTheme } from './AvaTheme';
import {qrDrawing, type QrMatrix, type XrayQrKind} from './XrayQrPayload';

type NativeQr = {
  scan(): Promise<string|null>;
  scanImage?(): Promise<string|null>;
  encode(text: string): Promise<QrMatrix>;
  share(text:string): Promise<unknown>;
};
export const nativeQr = NativeModules.AvaAndroidQr as NativeQr | undefined;
export type XrayQrOutput = {kind: XrayQrKind; value: string};

export default function XrayQrPreview({data, onClose, layoutTheme, colorScheme, language='fa'}: {
  data: XrayQrOutput | null; onClose: () => void; layoutTheme: LayoutTheme; colorScheme?: ColorScheme; language?:AppLanguage;
}) {
  const t = (fa:ComponentLabel) => componentText(language,fa);
  const rtl = isRtlLanguage(language);
  const textDirection = {textAlign:rtl?'right' as const:'left' as const};

  const palette = getLayoutTokens(layoutTheme,colorScheme);
  const {width} = useWindowDimensions();
  const side = Math.max(100, Math.min(344, Math.floor(width-72)));
  const [drawing,setDrawing] = useState<ReturnType<typeof qrDrawing>>(null);
  const [error,setError] = useState('');
  const [sharing,setSharing] = useState(false);
  const shareLock = useRef(false);
  const hide = () => { if (!shareLock.current) onClose(); };
  useEffect(() => {
    let current = true;
    setDrawing(null);
    setError('');
    if (data && nativeQr) {
      nativeQr.encode(data.value).then(matrix => {
        if (!current) return;
        const path = qrDrawing(matrix);
        if (!path) setError(t("ساخت QR موفق نبود."));
        else setDrawing(path);
      }).catch(e => {
        if (current) setError(e?.code === 'E_QR_TOO_LARGE'
          ? t("این لینک یا کانفیگ برای یک QR بیش از حد طولانیه.")
          : t("ساخت QR موفق نبود."));
      });
    }
    return () => {current = false;};
  }, [data,language]);
  const share = async () => {
    if (!data || !drawing || !nativeQr?.share || shareLock.current) return;
    shareLock.current = true;
    setSharing(true); setError('');
    try { await nativeQr.share(data.value); }
    catch { setError(t("اشتراک‌گذاری تصویر QR انجام نشد.")); }
    finally { shareLock.current = false; setSharing(false); }
  };
  const reduce = useReduceMotion();
  return <Modal visible={!!data} onRequestClose={hide} animationType={reduce ? 'none' : 'slide'}>
    <SafeAreaView style={[styles.root,{backgroundColor:Platform.OS==='android'?palette.hero:palette.page}]} edges={['top']}>
      <SafeAreaView style={[styles.root,{backgroundColor:palette.page}]} edges={['left','right','bottom']}>
      <StatusBar style={Platform.OS==='android' || palette.isDark ? 'light' : 'dark'} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={[styles.title,textDirection,{color:palette.ink,writingDirection:rtl?'rtl':'ltr'}]}>{data?.kind === 'subscription' ? t("QR لینک ساب") : t("QR کانفیگ تکی")}</Text>
        <Text style={[styles.note,textDirection,{color:palette.muted,writingDirection:rtl?'rtl':'ltr'}]}>{t("این تصویر اطلاعات اتصال رو داره. فقط برای کسی بفرست که می‌خوای بهش دسترسی بدی.")}</Text>
        {drawing ? <View accessible accessibilityLabel={t("تصویر کد QR")} accessibilityRole="image" style={styles.qrFrame}>
          <Svg width={side} height={side} viewBox={`0 0 ${drawing.size} ${drawing.size}`}>
            <Rect width={drawing.size} height={drawing.size} fill="#ffffff" />
            <Path d={drawing.d} fill="#000000" />
          </Svg>
        </View> : !error && <ActivityIndicator color={palette.accent} />}
        {!!error && <Text accessibilityLiveRegion="polite" style={[styles.note,textDirection,{color:palette.danger}]}>{error}</Text>}
        {drawing && nativeQr?.share && <Pressable accessibilityRole="button" disabled={sharing}
          onPress={() => void share()} style={({pressed})=>[styles.button,{backgroundColor:palette.accent,borderRadius:palette.controlRadius},pressed&&!sharing&&styles.pressed,sharing&&styles.faded]}>
          <Text style={{color:palette.actionInk,fontWeight:'600'}}>{sharing ? t("در حال آماده‌سازی…") : t("اشتراک‌گذاری تصویر QR")}</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" disabled={sharing} onPress={hide}
          style={({pressed})=>[styles.button,{backgroundColor:palette.panelAlt,borderColor:palette.line,borderWidth:1,borderRadius:palette.controlRadius},pressed&&!sharing&&styles.pressed,sharing&&styles.faded]}>
          <Text style={{color:palette.ink,fontWeight:'600'}}>{t("بستن")}</Text>
        </Pressable>
      </ScrollView>
      </SafeAreaView>
    </SafeAreaView>
  </Modal>;
}
const styles = StyleSheet.create({
  root:{flex:1},content:{padding:20,gap:16},
  title:{fontSize:21,lineHeight:30,fontWeight:'600',textAlign:'right'},note:{fontSize:14,lineHeight:22,textAlign:'right'},
  qrFrame:{alignSelf:'center',backgroundColor:'#ffffff',padding:12,borderRadius:16},
  button:{minHeight:48,padding:12,alignItems:'center',justifyContent:'center'},
  pressed:{opacity:.78},faded:{opacity:.58},
});
