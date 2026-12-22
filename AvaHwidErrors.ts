import {ui,type AppLanguage} from './AppLanguage';

export type HwidError='E_HWID_LIMIT'|'E_HWID_BLOCKED'|'E_HWID_REQUIRED'|'E_HWID_STORAGE';
export function hwidErrorCode(value:unknown):HwidError|null {
  const code=typeof value==='object'&&value!==null?(value as {code?:unknown}).code:value;
  return code==='E_HWID_LIMIT'||code==='E_HWID_BLOCKED'||code==='E_HWID_REQUIRED'||code==='E_HWID_STORAGE'?code:null;
}
export function hwidErrorMessage(value:unknown,language:AppLanguage):string|null {
  switch(hwidErrorCode(value)){
    case 'E_HWID_LIMIT':return ui(language,'ظرفیت دستگاه‌های مجاز این اشتراک تکمیل شده است؛ با مدیر سرویس تماس بگیر.','This subscription has reached its device limit. Contact your provider.');
    case 'E_HWID_BLOCKED':return ui(language,'این شناسهٔ دستگاه توسط پنل مسدود شده است؛ با مدیر سرویس تماس بگیر.','This device is blocked by the panel. Contact your provider.');
    case 'E_HWID_REQUIRED':return ui(language,'پنل شناسهٔ دستگاه را نپذیرفت؛ تنظیمات HWID را با مدیر سرویس بررسی کن.','The panel did not accept the device ID. Check the HWID settings with your provider.');
    case 'E_HWID_STORAGE':return ui(language,'شناسهٔ ثابت نصب قابل خواندن نیست. برای جلوگیری از ثبت دستگاه جدید، دریافت ساب متوقف شد.','The stored installation ID is unavailable. Subscription fetching stopped to avoid registering a new device.');
    default:return null;
  }
}
