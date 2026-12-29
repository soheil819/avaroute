import React, {useState} from 'react';
import {NativeModules, Pressable, StyleSheet, View} from 'react-native';
import {ControlLabel, Text, TextInput} from './AvaText';
import {isRtlLanguage, type AppLanguage} from './AppLanguage';
import type {ActiveLayoutPalette} from './AvaTheme';

export type DnsStatus = {phase:'disconnected'|'connecting'|'connected'|'stopping'|'failed';resolver:string|null;failure:string|null;supported:boolean};
export const initialDns:DnsStatus={phase:'disconnected',resolver:null,failure:null,supported:false};
export const dnsNative = NativeModules.AvaAndroidSetup as undefined | {
  dnsVpnStatus():Promise<DnsStatus>; startDnsVpn(ip:string):Promise<boolean>; stopDnsVpn():Promise<boolean>;
};

const copy = {
  card:['Change DNS without changing your IP','تغییر DNS بدون تغییر آی‌پی','IP değişmeden DNS’i değiştir','تغییر DNS بدون تغییر آی‌پی','گۆڕینی DNS بەبێ گۆڕینی ئای‌پی','Смена DNS без смены IP','更改 DNS，不改变 IP'],
  title:['Only DNS goes through this VPN. Your public IP and other traffic stay on your usual connection.','فقط DNS از این VPN عبور می‌کند. آی‌پی عمومی و بقیهٔ ترافیک روی اتصال معمول می‌ماند.','Bu VPN yalnızca DNS trafiğini taşır. Genel IP ve diğer trafik değişmez.','فقط DNS از ای VPN رد مووه. آی‌پی عمومی و بقیهٔ ترافیک رو اتصال معمول می‌مونه.','تەنیا DNS بەم VPNـەدا تێدەپەڕێت. ئای‌پیی گشتی و ترافیکی تر ناگۆڕێن.','Через VPN идут только DNS-запросы. Публичный IP и остальной трафик не меняются.','只有 DNS 请求经过此 VPN。公网 IP 和其他流量不变。'],
  input:['DNS server (IP or hostname, optional port)','آدرس IP یا دامنهٔ DNS (با پورت اختیاری)','DNS sunucusunun IPv4 adresi','آدرس IP یا دامنهٔ DNS (با پورت اختیاری)','ناونیشانی IPv4ی ڕاژەی DNS','IPv4-адрес DNS-сервера','DNS 服务器的 IPv4 地址'],
  note:['Uses unencrypted DNS. Apps with their own DNS can still bypass it.','DNS رمزگذاری نشده است. برنامه‌هایی که DNS خودشان را دارند ممکن است از آن استفاده نکنند.','DNS şifrelenmez. Kendi DNS’i olan uygulamalar bu ayarı atlayabilir.','DNS رمزگذاری نیَه. برنامه با DNS خودش ممکنه از ای تنظیم رد بووه.','DNS شفرە نەکراوە. بەرنامەی خاوەن DNSی تایبەت دەتوانێت ئەمە بەکار نەهێنێت.','DNS не шифруется. Приложения со своим DNS могут его обходить.','DNS 未加密。使用自身 DNS 的应用可能绕过此设置。'],
  start:['Enable Just DNS','روشن کردن Just DNS','Just DNS’i aç','Just DNS ره روشن کو','Just DNS چالاک بکە','Включить Just DNS','启用 Just DNS'],
  stop:['Turn off Just DNS','خاموش کردن Just DNS','Just DNS’i kapat','Just DNS ره خاموش کو','Just DNS ناچالاک بکە','Выключить Just DNS','关闭 Just DNS'],
  on:['Just DNS is active','Just DNS فعال است','Just DNS etkin','Just DNS فعاله','Just DNS چالاکە','Just DNS включён','Just DNS 已启用'],
  working:['Applying DNS settings…','در حال تغییر تنظیمات DNS…','DNS ayarları uygulanıyor…','تنظیمات DNS داره عوض مووه…','ڕێکخستنەکانی DNS جێبەجێ دەکرێن…','Применяются настройки DNS…','正在应用 DNS 设置…'],
  invalid:['Enter a valid DNS host and port.','آدرس و پورت معتبر DNS وارد کن.','Geçerli bir IPv4 adresi gir.','یه آدرس IPv4 درست بنویس.','ناونیشانێکی IPv4ی دروست بنووسە.','Введите корректный IPv4-адрес.','请输入有效的 IPv4 地址。'],
  busy:['Disconnect the current VPN before enabling Just DNS.','قبل از روشن کردن Just DNS، VPN فعلی را قطع کن.','Önce mevcut VPN bağlantısını kes.','اول VPN فعلی ره قطع کو.','سەرەتا VPNـە ئێستاکە ببڕە.','Сначала отключите текущий VPN.','请先断开当前 VPN。'],
  private:['Set Android Private DNS to Automatic or Off first.','اول در اندروید Private DNS را روی خودکار یا خاموش بگذار.','Önce Android Özel DNS’i Otomatik veya Kapalı yap.','اول تو اندروید Private DNS ره خودکار یا خاموش کو.','سەرەتا Private DNS لە ئەندرۆید بکە بە خۆکار یان ناچالاک.','Сначала установите для частного DNS режим «Автоматически» или «Выкл.».','请先将 Android 私人 DNS 设为“自动”或“关闭”。'],
  consent:['Android VPN permission wasn’t granted.','مجوز VPN اندروید داده نشد.','Android VPN izni verilmedi.','اجازهٔ VPN اندروید داده نَبوو.','مۆڵەتی VPNی ئەندرۆید نەدرا.','Разрешение Android на VPN не выдано.','未授予 Android VPN 权限。'],
  failed:['Couldn’t change the Just DNS connection.','تغییر وضعیت اتصال Just DNS انجام نشد.','Just DNS bağlantı durumu değiştirilemedi.','وضع اتصال Just DNS عوض نَبوو.','دۆخی پەیوەندیی Just DNS نەگۆڕدرا.','Не удалось изменить состояние Just DNS.','无法更改 Just DNS 连接状态。'],
  unsupported:['Just DNS isn’t available on this device.','Just DNS روی این دستگاه در دسترس نیست.','Just DNS bu cihazda kullanılamıyor.','Just DNS رو ای دستگاه نیه.','Just DNS لەم ئامێرە بەردەست نییە.','Just DNS недоступен на этом устройстве.','此设备不支持 Just DNS。'],
};
const locales=['en','fa','tr','lrc','ckb','ru','zh-Hans'];
export const dnsText=(language:AppLanguage,key:keyof typeof copy)=>copy[key][Math.max(0,locales.indexOf(language))];

export default function JustDns({language,palette:p,status,blocked,busy,toggle,host,setHost}: {
  language:AppLanguage;palette:ActiveLayoutPalette;status:DnsStatus;blocked:boolean;busy:boolean;toggle:(ip:string)=>Promise<void>;host:string;setHost:(ip:string)=>void;
}) {
  const t=(key:keyof typeof copy)=>dnsText(language,key);
  const rtl=isRtlLanguage(language);
  const align=rtl?'right':'left';
  const dir=rtl?'rtl':'ltr';
  const [message,setMessage]=useState<keyof typeof copy|null>(null);
  const [focused,setFocused]=useState(false);
  const on=status.phase==='connected';
  const waiting=busy || status.phase==='connecting'||status.phase==='stopping';
  const disabled=waiting||(!on&&(blocked||!status.supported||!host.trim()));
  const submit=async()=>{
    setMessage(null);
    try {
      const ip=host.trim().replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>='۰'?0x06f0:0x0660)));
      await toggle(ip);
      if(ip) setHost(ip);
    }
    catch (e) {
      const code=(e as {code?:string})?.code;
      setMessage(code==='input'?'invalid':code==='busy'?'busy':code==='private'?'private':code==='consent'?'consent':'failed');
    }
  };
  return <View style={[styles.card,{backgroundColor:p.panel,borderColor:p.line,borderRadius:p.surfaceRadius}]}>
    {on&&<View style={[styles.statusBadge,{alignSelf:rtl?'flex-end':'flex-start',flexDirection:rtl?'row-reverse':'row',backgroundColor:p.accentSoft,borderColor:p.success}]}>
      <View style={[styles.statusDot,{backgroundColor:p.success}]}/>
      <Text style={[styles.statusLabel,{color:p.success,writingDirection:dir}]}>{t('on')}</Text>
    </View>}
    <Text style={[styles.note,{textAlign:align,writingDirection:dir,color:p.ink}]}>{t('title')}</Text>
    <Text style={[styles.note,{textAlign:align,writingDirection:dir,color:p.muted}]}>{t('note')}</Text>
    <Text style={[styles.label,{textAlign:align,writingDirection:dir,color:p.muted}]}>{t('input')}</Text>
    <TextInput value={on?(status.resolver??host):host} editable={!on&&!waiting} maxLength={259}
      onChangeText={value=>{setHost(value);setMessage(null);}}
      onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
      returnKeyType="go" onSubmitEditing={()=>{if(!disabled)void submit();}}
      accessibilityLabel={t('input')} placeholder="1.1.1.1" placeholderTextColor={p.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url"
      style={[styles.input,{borderRadius:p.controlRadius,borderColor:focused&&!on&&!waiting?p.accent:p.line,borderWidth:focused&&!on&&!waiting?1.5:1,backgroundColor:p.field,color:p.ink}]}/>
    <Pressable onPress={()=>void submit()} accessibilityRole="button" accessibilityLabel={t(waiting?'working':on?'stop':'start')} disabled={disabled}
      accessibilityState={{disabled,busy:waiting}}
      style={({pressed})=>[styles.button,{borderRadius:p.controlRadius,backgroundColor:on?p.panelAlt:p.accent,borderWidth:on?1:0,borderColor:p.line},pressed&&!disabled&&styles.pressed,disabled&&styles.faded]}>
      <ControlLabel style={{color:on?p.ink:p.actionInk,fontWeight:'600'}}>{t(waiting?'working':on?'stop':'start')}</ControlLabel>
    </Pressable>
    {(blocked||!status.supported||message)&&<View style={[styles.noticeBox,{backgroundColor:p.dangerSoft,borderColor:p.danger,borderRadius:p.controlRadius}]}>
      <Text accessibilityLiveRegion="polite" style={[styles.note,{textAlign:align,writingDirection:dir,color:p.danger}]}>
        {t(message??(blocked?'busy':'unsupported'))}
      </Text>
    </View>}
  </View>;
}

const styles=StyleSheet.create({
  card:{padding:16,borderWidth:1,gap:12},
  statusBadge:{direction:'ltr',alignSelf:'flex-start',alignItems:'center',gap:6,paddingHorizontal:10,paddingVertical:4,borderRadius:10,borderWidth:1},
  statusDot:{width:6,height:6,borderRadius:3},
  statusLabel:{fontSize:12.5,lineHeight:18,fontWeight:'600'},
  label:{fontSize:13,lineHeight:20,fontWeight:'600'},
  note:{fontSize:13.5,lineHeight:21},
  input:{minHeight:48,paddingHorizontal:12,borderWidth:1,textAlign:'left',writingDirection:'ltr',fontFamily:'monospace'},
  button:{minHeight:48,justifyContent:'center',alignItems:'center',paddingHorizontal:12,paddingVertical:8},
  noticeBox:{paddingHorizontal:12,paddingVertical:10,borderWidth:1},
  pressed:{opacity:.78},
  faded:{opacity:.58},
});
