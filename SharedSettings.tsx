import {isRtlLanguage, languageChoices, type AppLanguage} from './AppLanguage';
import {adminUi} from './AdminTranslations';
import {componentText} from './ComponentTranslations';
import React from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, {Path} from 'react-native-svg';
import HeaderControl from './HeaderControl';
import {avaFontFamily,ControlLabel,kurdishFontFamily,Text} from './AvaText';
import {useReduceMotion} from './AvaConnectionOrb';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colorSchemes, defaultColorScheme, getLayoutTokens, type ColorScheme, type LayoutTheme } from './AvaTheme';

export type ThemeSettingsProps = {
  layoutTheme: LayoutTheme;
  colorScheme?: ColorScheme;
  onSelectTheme: (layout: LayoutTheme, colorScheme: ColorScheme) => void;
};

type Props = ThemeSettingsProps & {
  visible: boolean;
  onClose: () => void;
  language?: AppLanguage;
  initialSection?: 'connection' | 'apps' | 'appearance' | 'language' | 'debug';
  onSectionChange?: (section: 'connection' | 'apps' | 'appearance' | 'language' | 'debug') => void;
  onSelectLanguage?: (language: AppLanguage) => void;
  children?: React.ReactNode;
  appearanceExtras?: React.ReactNode;
  appTraffic?: React.ReactNode;
  debugPanel?: React.ReactNode;
};

const layouts = [
  { id: 'neon', fa: 'نئون', en: 'Neon', subFa: 'تیره و زنده', subEn: 'Dark operational' },
  { id: 'atlas', fa: 'اطلس', en: 'Atlas', subFa: 'کاغذی و روشن', subEn: 'Warm paper' },
  { id: 'glass', fa: 'شیشه‌ای', en: 'Glass', subFa: 'تیره و نیمه‌شفاف', subEn: 'Frosted glass' },
] as const;

export default function SharedSettings({ visible, onClose, layoutTheme, colorScheme = defaultColorScheme, onSelectTheme, language = 'fa', onSelectLanguage, children, initialSection, onSectionChange, appearanceExtras, appTraffic, debugPanel }: Props) {
  const rtl = isRtlLanguage(language);
  const reduce = useReduceMotion();
  const { width, fontScale } = useWindowDimensions();
  const wrapLayouts = width < 340 || fontScale > 1.25;
  const tr = (fa: string, en: string) => adminUi(language, fa, en);
  const [section,setSection] = React.useState<'connection'|'apps'|'appearance'|'language'|'debug'>(() => children ? 'connection' : 'appearance');
  const sections: Array<'connection'|'apps'|'appearance'|'language'|'debug'> = [
    ...(children ? ['connection' as const] : []),
    ...(appTraffic ? ['apps' as const] : []),
    'appearance',
    ...(onSelectLanguage ? ['language' as const] : []),
    ...(debugPanel ? ['debug' as const] : []),
  ];
  const scroll = React.useRef<ScrollView>(null);
  React.useEffect(() => {
    if (visible && initialSection) {
      setSection(initialSection);
      onSectionChange?.(initialSection);
      scroll.current?.scrollTo({y:0,animated:false});
    }
  }, [visible, initialSection]);
  React.useEffect(() => {
    if (visible) onSectionChange?.(section);
  }, [visible, section]);
  const theme = getLayoutTokens(layoutTheme, colorScheme);
  const isDefaultColor = colorScheme === defaultColorScheme;
  // Settings uses opaque surface fallbacks so theme and connection controls stay legible.
  const surface = { backgroundColor: theme.panel, borderColor: theme.line, borderRadius: theme.surfaceRadius };
  const caption = [styles.caption, { color: theme.muted }, rtl && styles.textRtl];
  const heading = [styles.heading, { color: theme.ink }, rtl && styles.textRtl];
  const subHeading = [styles.subHeading, { color: theme.ink }, rtl && styles.textRtl];
  const choiceStyle = (selected: boolean, pressed = false) => [
    styles.choice,
    { backgroundColor: selected ? theme.accentSoft : pressed ? theme.raised : theme.panelAlt,
      borderColor: selected ? theme.accent : theme.line, borderWidth: selected ? 1.5 : 1,
      borderRadius: theme.controlRadius },
  ];

  const twoByTwoTabs = sections.length >= 4;
  return <Modal visible={visible} onRequestClose={onClose} animationType={reduce ? 'none' : 'slide'} presentationStyle="fullScreen">
    <SafeAreaView style={[styles.safe, {backgroundColor:Platform.OS==='android' ? theme.hero : theme.page}]} edges={['top']}>
      <SafeAreaView style={[styles.safe,{backgroundColor:theme.page}]} edges={['left','right','bottom']}>
      {/* Android shows light system icons on this dialog's own window. Keep the top inset dark in Atlas too. */}
      <StatusBar style={Platform.OS==='android' || theme.isDark ? 'light' : 'dark'} />
      <View style={[styles.header, { borderBottomColor: theme.line, backgroundColor: theme.nav }, rtl && styles.rowRtl]}>
        <Text accessibilityRole="header" textBreakStrategy="simple" style={[styles.title,rtl && styles.textRtl,{color:theme.ink}]}>{tr('تنظیمات برنامه', 'App settings')}</Text>
        <HeaderControl label={tr('بستن','Close')} onPress={onClose} icon="close" rtl={rtl} palette={theme}/>
      </View>
      <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        {sections.length > 1 && <View accessibilityRole="tablist" style={[styles.sections,rtl && styles.rowRtl,{backgroundColor:theme.nav,borderColor:theme.line}]}>
          {sections.map(key => <Pressable key={key} accessibilityRole="tab" accessibilityState={{selected:section===key}}
            onPress={() => {Keyboard.dismiss();setSection(key);onSectionChange?.(key);scroll.current?.scrollTo({y:0,animated:false});}}
            style={({pressed}) => [...choiceStyle(section===key, pressed), styles.tabChoice, twoByTwoTabs && styles.tabChoiceGrid]}>
            <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}
              style={{color:section===key?theme.accent:theme.ink,fontWeight:section===key?'600':'500',fontSize:13.5}}>
              {key==='connection' ? tr('اتصال و دسترسی‌ها', 'Connection') : key==='apps' ? componentText(language, 'ترافیک برنامه‌ها') : key === 'appearance' ? tr('ظاهر و رنگ', 'Appearance') : key === 'debug' ? tr('دیباگ','Debug') : tr('زبان','Language')}
            </ControlLabel>
          </Pressable>)}
        </View>}
        <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {!!children && <View style={[styles.sectionContent,section!=='connection' && styles.hidden]}>{children}</View>}
          {!!appTraffic && <View style={[styles.sectionContent,section!=='apps' && styles.hidden]}>{appTraffic}</View>}
          {!!debugPanel && <View style={[styles.sectionContent,section!=='debug' && styles.hidden]}>{debugPanel}</View>}
          {onSelectLanguage && section === 'language' && <View style={[styles.card, surface]}>
            <Text accessibilityRole="header" style={heading}>{tr('زبان برنامه', 'App language')}</Text>
            <View accessibilityRole="radiogroup" style={[styles.swatches, rtl && styles.rowRtl]}>
              {languageChoices.map(item => {
                const selected = language === item.id;
                return <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{checked:selected}}
                  accessibilityLabel={item.label} onPress={() => onSelectLanguage(item.id)}
                  style={({pressed}) => [...choiceStyle(selected, pressed), item.id === 'en' ? styles.primaryLanguage : styles.languageChoice]}>
                  <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{
                    color:selected ? theme.accent : theme.ink,fontWeight:selected?'600':'500',
                    fontFamily:item.id === 'ckb' ? kurdishFontFamily : avaFontFamily,
                  }}>{item.label}</ControlLabel>
                </Pressable>;
              })}
            </View>
          </View>}
          <View style={[styles.card, surface, section!=='appearance' && styles.hidden]}>
            <Text accessibilityRole="header" style={heading}>{tr('تم', 'Theme')}</Text>
            <Text style={caption}>{tr('همین تم در کلاینت VPN و مدیر سرور اعمال می‌شود.', 'The VPN client and server manager share this theme.')}</Text>
            <Text style={subHeading}>{tr('چیدمان', 'Layout')}</Text>
            <View accessibilityRole="radiogroup" style={[styles.layoutRow, wrapLayouts && styles.layoutWrap, rtl && styles.rowRtl]}>
              {layouts.map(item => {
                const selected = layoutTheme === item.id;
                const preview = getLayoutTokens(item.id, colorScheme);
                const isGlassPreview = item.id === 'glass' && !!preview.glass;
                return <Pressable key={item.id} testID={'ava-theme-layout-'+item.id} accessibilityRole="radio" accessibilityState={{checked: selected}}
                  onPress={() => onSelectTheme(item.id, colorScheme)}
                  style={({pressed}) => [...choiceStyle(selected, pressed), wrapLayouts ? styles.layoutChoiceWrapped : styles.flexChoice, styles.layoutChoice]}>
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                    style={[styles.layoutPreview,{backgroundColor:preview.page,borderColor:isGlassPreview ? preview.glass!.border : preview.line}]}>
                    {isGlassPreview && <View style={[styles.glassPreviewSheen,{backgroundColor:preview.glass!.highlight}]}/>}
                    <View style={[styles.layoutPreviewOrb,{
                      backgroundColor:isGlassPreview ? preview.glass!.card : preview.panel,
                      borderColor:item.id==='atlas'?preview.ink:preview.accent,
                    }]}>
                      <View style={[styles.layoutPreviewDot,{backgroundColor:preview.accent}]}/>
                    </View>
                    <View style={[styles.layoutPreviewBar,{
                      backgroundColor:isGlassPreview ? preview.glass!.cardAlt : preview.panel,
                      borderColor:isGlassPreview ? preview.glass!.border : preview.line,
                    }]}/>
                  </View>
                  <ControlLabel numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}
                    style={{color: selected ? theme.accent : theme.ink, fontWeight: selected ? '600' : '500', fontSize: 14}}>{tr(item.fa, item.en)}</ControlLabel>
                  <Text numberOfLines={2} style={[styles.layoutSub,{color:theme.muted}]}>{tr(item.subFa, item.subEn)}</Text>
                </Pressable>;
              })}
            </View>
            {layoutTheme === 'glass' && <Text style={caption}>
              {tr('تم شیشه‌ای روی پس‌زمینهٔ آرام شفاف است و در ورودی‌ها و بخش‌های حساس از سطوح خوانای غیرشفاف استفاده می‌کند.', 'Glass uses frosted translucent cards over calm backdrops, with readable opaque fallbacks for inputs and sheets.')}
            </Text>}
            <Text style={subHeading}>{tr('رنگ‌بندی', 'Color palette')}</Text>
            <View accessibilityRole="radiogroup" style={[styles.swatches, rtl && styles.rowRtl]}>
              {colorSchemes.map(preset => {
                const selected = colorScheme === preset.id;
                return <Pressable key={preset.id} testID={'ava-theme-scheme-'+preset.id}
                  accessibilityRole="radio" accessibilityState={{checked: selected}}
                  accessibilityLabel={tr(preset.name,preset.nameEn)}
                  onPress={() => onSelectTheme(layoutTheme, preset.id)}
                  style={({pressed}) => [...choiceStyle(selected, pressed), styles.colorChoice]}>
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.swatchRow}>
                    <View style={styles.swatch}>
                      <View style={[styles.color, {backgroundColor: preset.primary}]} />
                      <View style={[styles.color, {backgroundColor: preset.secondary}]} />
                    </View>
                    {selected && <View style={[styles.checkDot,{backgroundColor:theme.accent}]}>
                      <Svg width={10} height={10} viewBox="0 0 16 16" accessible={false}>
                        <Path d="M3.2 8.4 6.5 11.7 12.8 4.8" fill="none" stroke={theme.actionInk} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"/>
                      </Svg>
                    </View>}
                  </View>
                  <ControlLabel style={{color: selected ? theme.accent : theme.ink, fontWeight: selected ? '600' : '500'}}>{tr(preset.name,preset.nameEn)}</ControlLabel>
                </Pressable>;
              })}
            </View>
            <Pressable accessibilityRole="button" accessibilityState={{selected:false,disabled:isDefaultColor}} disabled={isDefaultColor}
              onPress={() => onSelectTheme(layoutTheme, defaultColorScheme)}
              style={({pressed}) => [...choiceStyle(false, pressed), isDefaultColor && styles.disabled]}>
              <ControlLabel style={{color: isDefaultColor ? theme.muted : theme.accent, fontWeight: '600'}}>{tr('بازگشت به رنگ پایه', 'Reset color')}</ControlLabel>
            </Pressable>
            {appearanceExtras}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  safe: {flex: 1},
  header: {direction: 'ltr', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 12},
  rowRtl: {flexDirection: 'row-reverse'},
  textRtl: {textAlign: 'right', writingDirection: 'rtl'},
  title: {fontWeight: '600', fontSize: 19, lineHeight: 28, flex: 1, minWidth:0},
  heading: {fontWeight: '600', fontSize: 16, lineHeight: 24},
  subHeading: {fontWeight: '600', fontSize: 14, lineHeight: 20, marginTop: 4},
  caption: {fontSize: 13, lineHeight: 21},
  content: {padding: 16, paddingBottom: 32, gap: 16},
  sections:{direction:'ltr',flexDirection:'row',flexWrap:'wrap',gap:8,paddingHorizontal:16,paddingVertical:12,borderBottomWidth:StyleSheet.hairlineWidth},
  sectionContent:{gap:16},
  hidden:{display:'none'},
  card: {borderWidth: 1, padding: 16, gap: 12},
  layoutRow: {direction: 'ltr', flexDirection: 'row', gap: 8},
  layoutWrap: {flexWrap: 'wrap'},
  flexChoice: {flex: 1, minWidth: 0},
  layoutChoiceWrapped: {flexBasis: '46%', flexGrow: 1, minWidth: 120},
  tabChoice: {flex: 1, minWidth: 96},
  tabChoiceGrid: {flexBasis: '47%', flexGrow: 1, minWidth: 0},
  layoutChoice: {paddingVertical: 12, paddingHorizontal: 8, gap: 6},
  layoutPreview: {width: '100%', height: 40, borderRadius: 10, borderWidth: 1, padding: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, overflow: 'hidden'},
  glassPreviewSheen: {position: 'absolute', top: 0, left: 0, right: 0, height: 1},
  layoutPreviewOrb: {width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  layoutPreviewDot: {width: 8, height: 8, borderRadius: 4},
  layoutPreviewBar: {flex: 1, height: 12, borderRadius: 6, borderWidth: 1},
  layoutSub: {fontSize: 11.5, lineHeight: 16, textAlign: 'center'},
  choice: {minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderWidth: 1},
  primaryLanguage: {flexBasis:'100%',flexGrow:0},
  languageChoice: {flexBasis: '46%', flexGrow: 1},
  colorChoice: {flexBasis: '46%', flexGrow: 1, minHeight: 64, gap: 6},
  swatches: {direction: 'ltr', flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  swatchRow: {direction: 'ltr', flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: 6},
  swatch: {flex: 1, flexDirection: 'row', overflow: 'hidden', borderRadius: 6, height: 12},
  checkDot: {width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center'},
  color: {flex: 1},
  disabled: {opacity: 0.5},
});
