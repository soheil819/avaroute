import React,{useEffect,useRef,useState} from 'react';
import {Keyboard,Pressable,StyleSheet,View,type TextStyle} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import {nativeQr} from './XrayQrPreview';
import {isAvaIssuedLink as isLink,isAvaMmdLink,queryAvaAccount,type AvaAccount as Account,type AvaImportResult} from './AvaServiceAccount';
import {ControlLabel,Text,TextInput} from './AvaText';
import {formatLocale,isRtlLanguage,type AppLanguage} from './AppLanguage';
import {getLayoutTokens,type ColorScheme,type LayoutTheme} from './AvaTheme';

type Props={visible:boolean;language:AppLanguage;layoutTheme:LayoutTheme;colorScheme?:ColorScheme;
  saved:{id:string;label:string}[];loadSaved:(id:string)=>Promise<string|null>;
  importLink:(url:string,id?:string,afterScan?:boolean)=>Promise<AvaImportResult>};
const translated:Record<string,[string,string]> = {
  active:['فعال','Active'],expired:['منقضی','Expired'],limited:['اتمام حجم','Quota reached'],disabled:['غیرفعال','Disabled'],
  on_hold:['در انتظار شروع','On hold'],
};
export default function AvaServiceSettings({visible,language,layoutTheme,colorScheme,saved,loadSaved,importLink}:Props) {
  const [expanded,setExpanded]=useState(false),[link,setLink]=useState(''),[id,setId]=useState<string>(),[account,setAccount]=useState<Account|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[picker,setPicker]=useState(false);
  const [focused,setFocused]=useState(false);
  const epoch=useRef(0);
  const palette=getLayoutTokens(layoutTheme,colorScheme);
  const rtl=isRtlLanguage(language),isFa=language==='fa';
  const t=(fa:string,en:string)=>isFa?fa:en;
  const state=(key:string)=>translated[key]?.[isFa?0:1]||t('نامشخص','Unknown');
  const alignment={textAlign:rtl?'right' as const:'left' as const,writingDirection:rtl?'rtl' as const:'ltr' as const};
  const text: TextStyle[]=[alignment,{color:palette.ink,fontSize:13.5,lineHeight:21,fontVariant:['tabular-nums']}];
  const control={backgroundColor:palette.panelAlt,borderColor:palette.line,borderRadius:palette.controlRadius};
  useEffect(()=>{
    if(!visible){epoch.current++;setExpanded(false);setLink('');setId(undefined);setAccount(null);setBusy(false);setError('');setPicker(false);}
  },[visible]);
  async function get(raw=link, known=id) {
    const current=++epoch.current;
    const url=raw.trim();
    if(!isLink(url)){
      setError(t('لینک اختصاصی AvaMeshSystem را وارد کن.','Enter an AvaMeshSystem service link.'));
      return;
    }
    setBusy(true);setError('');
    try{
      if(isAvaMmdLink(url)){
        const imported=await importLink(url,known);
        if(epoch.current!==current)return;
        if(!imported.ok){
          setError(imported.error);setAccount(null);
          // An expired account can still have readable time/quota on Core.
          const status=await queryAvaAccount(url).catch(()=>null);
          if(epoch.current===current&&status){setAccount(status);setLink(url);setId(known);}
          return;
        }
      }
      const data=await queryAvaAccount(url);
      if(epoch.current===current){setAccount(data);setLink(url);setId(known);}
    }catch(e){
      if(epoch.current===current){
        setError((e as {code?:string})?.code==='E_AVA_LINK'
          ?t('لینک پیدا نشد یا لغو شده.','Link not found or revoked.')
          :t('سرویس پاسخ نداد؛ دوباره امتحان کن.','Service did not respond. Try again.'));
        setAccount(null);
      }
    }finally{if(epoch.current===current)setBusy(false);}
  }
  async function scan(fromImage:boolean){
    if(busy||!nativeQr||fromImage&&!nativeQr.scanImage)return;
    const current=++epoch.current;
    setBusy(true);setError('');Keyboard.dismiss();
    try{
      const payload=await (fromImage?nativeQr.scanImage!():nativeQr.scan());
      if(epoch.current!==current||payload===null)return;
      const value=payload.trim();
      if(!isLink(value)){
        setError(t('این QR حاوی لینک اختصاصی AvaMeshSystem نیست.','This QR does not contain an AvaMeshSystem service link.'));
        return;
      }
      setLink(value);setId(undefined);setAccount(null);setPicker(false);
      const imported=await importLink(value,undefined,true);
      if(!imported.ok&&epoch.current===current)setError(imported.error);

    }catch(e){
      if(epoch.current===current)setError((e as {code?:string})?.code==='E_QR_CAMERA_PERMISSION'
        ?t('برای اسکن به دوربین اجازه بده، یا تصویر QR رو انتخاب کن.','Allow camera access or choose a QR image.')
        :t('خواندن QR موفق نبود.','Could not read the QR code.'));
    }finally{if(epoch.current===current)setBusy(false);}
  }
  async function choose(next:string){
    const current=++epoch.current;
    setBusy(true);setAccount(null);setPicker(false);setError('');
    try{
      const value=await loadSaved(next);
      if(epoch.current!==current)return;
      if(!value)throw Error();
      setLink(value);setId(next);
      if(!isLink(value))throw Error();
      await get(value,next);
    }catch{if(epoch.current===current)setError(t('این لینک، ساب اختصاصی Ava نیست.','This is not an Ava Service link.'));}
    finally{if(epoch.current===current)setBusy(false);}
  }
  const action=(label:string,onPress:()=>void,disabled=false,primary=false)=><Pressable accessibilityRole="button"
    accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[styles.control,control,primary&&{backgroundColor:palette.accent,borderColor:palette.accent},pressed&&!disabled&&styles.pressed,disabled&&{opacity:.5}]}>
    <ControlLabel style={{color:primary?palette.actionInk:palette.ink,fontWeight:'600'}}>{label}</ControlLabel>
  </Pressable>;
  const amount=(n:number|null)=>n===null?t('نامشخص','Unknown'):
    new Intl.NumberFormat(formatLocale(language),{maximumFractionDigits:2}).format(n/1073741824)+' GB';
  const expiry=account?.expires_at?new Date(account.expires_at):null;
  return <View style={[styles.card,{backgroundColor:palette.panel,borderColor:palette.line,borderRadius:palette.surfaceRadius}]}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}}
      style={({pressed})=>[styles.disclosure,{flexDirection:rtl?'row-reverse':'row'},control,pressed&&styles.pressed]}
      onPress={()=>setExpanded(!expanded)}>
      <Text style={[styles.title,alignment,{color:palette.ink,writingDirection:rtl?'rtl':'ltr',flex:1}]}>{t('سرویس Ava','Ava Service')}</Text>
      <Svg accessible={false} width={16} height={16} viewBox="0 0 24 24">
        <Path d={expanded?'m6 15 6-6 6 6':'m6 9 6 6 6-6'} fill="none" stroke={palette.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/>
      </Svg>
    </Pressable>
    {expanded&&<>
      <Text style={[alignment,{color:palette.muted,fontSize:13,lineHeight:20,writingDirection:rtl?'rtl':'ltr'}]}>{t('لینک اختصاصی صادرشده از AvaMeshSystem را وارد کن.','Enter your link issued by AvaMeshSystem.')}</Text>
      <TextInput value={link} editable={!busy} onChangeText={value=>{epoch.current++;setBusy(false);setLink(value);setId(undefined);setAccount(null);setError('');}}
        onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
        accessibilityLabel={t('لینک اختصاصی ساب','Private subscription link')} placeholder="https://…/ava/sub/…"
        placeholderTextColor={palette.muted} autoCapitalize="none" autoCorrect={false} autoComplete="off"
        keyboardType="url" maxLength={8192} onSubmitEditing={()=>{if(!busy&&link.trim())void get();}} style={[styles.input,control,{borderColor:focused?palette.accent:palette.line,borderWidth:focused?1.5:1,backgroundColor:palette.field,color:palette.ink,writingDirection:'ltr',textAlign:'left',fontFamily:'sans-serif'}]}/>
      {nativeQr&&action(t('اسکن QR با دوربین','Scan QR with camera'),()=>void scan(false),busy)}
      {nativeQr?.scanImage&&action(t('خواندن QR از تصویر','Scan QR from image'),()=>void scan(true),busy)}
      {!!saved.length&&action(t('انتخاب از ساب‌های ذخیره‌شده','Choose a saved subscription'),()=>setPicker(!picker),busy)}
      {picker&&!!saved.length&&<View style={[styles.pickerList,{borderColor:palette.line,backgroundColor:palette.panelAlt,borderRadius:palette.controlRadius}]}>
        {saved.map(item=><React.Fragment key={item.id}>{action(item.label,()=>void choose(item.id),busy)}</React.Fragment>)}
      </View>}
      {action(busy?t('در حال بررسی…','Checking…'):isAvaMmdLink(link.trim())?t('دریافت کانفیگ‌ها','Import configurations'):t('نمایش وضعیت سرویس','Check service status'),()=>void get(),busy||!link.trim(),!account)}
      {!!error&&<View style={[styles.errorBanner,{backgroundColor:palette.dangerSoft,borderColor:palette.danger,borderRadius:palette.controlRadius}]}>
        <Text accessibilityLiveRegion="polite" style={[alignment,{color:palette.danger,lineHeight:20,writingDirection:rtl?'rtl':'ltr'}]}>{error}</Text>
      </View>}
      {account&&<View style={[styles.info,{backgroundColor:palette.panelAlt,borderColor:palette.line,borderRadius:palette.controlRadius}]}>
        <Text style={text}>{t('وضعیت: ','Status: ')+state(account.status)}</Text>
        <Text style={text}>{t('مصرف: ','Used: ')+amount(account.used_bytes)}</Text>
        <Text style={text}>{t('ماندهٔ حجم: ','Remaining: ')+(account.limit_bytes===0?t('نامحدود','Unlimited'):
          amount(account.limit_bytes===null||account.used_bytes===null?null:Math.max(0,account.limit_bytes-account.used_bytes)))}</Text>
        <Text style={text}>{t('انقضا: ','Expires: ')+(account.first_connection_days!=null
          ?t(account.first_connection_days+' روز از اولین اتصال',account.first_connection_days+' days from first connection')
          :expiry&&Number.isFinite(expiry.getTime())?expiry.toLocaleString(formatLocale(language))
          :account.expiry_unlimited===true?t('بدون انقضا','No expiry'):account.expiry_unlimited===false?t('نامشخص','Unknown'):t('نامشخص یا نامحدود','Unknown or unlimited'))}</Text>
        {action(t('دریافت کانفیگ‌ها','Import configurations'),()=>void importLink(link,id),busy,true)}
      </View>}
    </>}
  </View>;
}
const styles=StyleSheet.create({
  card:{padding:16,borderWidth:1,gap:12},
  disclosure:{direction:'ltr',minHeight:48,borderWidth:1,alignItems:'center',justifyContent:'space-between',paddingHorizontal:12,gap:8},
  title:{fontSize:15,lineHeight:22,fontWeight:'600'},
  control:{minHeight:44,borderWidth:1,justifyContent:'center',alignItems:'center',paddingHorizontal:12},
  pressed:{opacity:.78},
  input:{minHeight:48,borderWidth:1,paddingHorizontal:12,textAlign:'left',writingDirection:'ltr'},
  errorBanner:{paddingHorizontal:12,paddingVertical:10,borderWidth:1},
  pickerList:{padding:8,borderWidth:1,gap:8},
  info:{gap:8,padding:12,borderWidth:1},
});
