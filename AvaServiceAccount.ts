import {NativeModules} from 'react-native';

export type AvaAccount={status:string;used_bytes:number|null;limit_bytes:number|null;expires_at:string|null;
  expiry_unlimited?:boolean;first_connection_days?:number|null};
export type AvaImportResult={ok:true}|{ok:false;error:string};

const service=NativeModules.AvaXray as {queryAvaService?:(url:string)=>Promise<string>}|undefined;
export const isAvaServiceLink=(s:string)=>/^https:\/\/[^/@?#\s]+\/ava\/sub\/[A-Za-z0-9_-]{43}$/.test(s);
export const isAvaMmdLink=(s:string)=>/^https:\/\/[^/@?#\s]+\/ava\/mmd\/sub\/[A-Za-z0-9_-]{43}$/.test(s);
export const isAvaIssuedLink=(s:string)=>isAvaServiceLink(s)||isAvaMmdLink(s);

const safeText=(x:unknown,max:number)=>
  typeof x==='string'&&x.length<=max&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(x)?x:null;
const int=(n:unknown,max:number):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=max;

/** Read account status only. Renewal requests and receipt uploads are intentionally unsupported. */
export async function queryAvaSubscriptionUsername(url:string):Promise<string|null>{
  if(!isAvaIssuedLink(url)||!service?.queryAvaService)return null;
  const response=JSON.parse(await service.queryAvaService(url));
  return safeText(response?.username,128)?.trim()||null;
}

export async function queryAvaAccount(url:string):Promise<AvaAccount> {
  if(!isAvaIssuedLink(url)||!service?.queryAvaService)throw Error('Invalid Ava Service link');
  const a=JSON.parse(await service.queryAvaService(url));
  if(!a||typeof a!=='object'||typeof a.status!=='string'||(a.expires_at!==null&&typeof a.expires_at!=='string'))throw Error();
  const amount=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:null;
  return {status:a.status,used_bytes:amount(a.used_bytes),limit_bytes:amount(a.limit_bytes),
    expires_at:a.expires_at,expiry_unlimited:typeof a.expiry_unlimited==='boolean'?a.expiry_unlimited:undefined,
    first_connection_days:int(a.first_connection_days,105000000)?a.first_connection_days:null};
}

export function remainingAvaAccount(a:AvaAccount,now=Date.now()) {
  const expiry=a.expires_at ? Date.parse(a.expires_at) : NaN;
  return {
    days:Number.isFinite(expiry)?Math.max(0,Math.ceil((expiry-now)/86400000)):null,
    minutes:Number.isFinite(expiry)?Math.max(0,Math.ceil((expiry-now)/60000)):null,
    unlimited:a.limit_bytes===0,
    bytes:a.limit_bytes===null||a.limit_bytes===0||a.used_bytes===null?null:Math.max(0,a.limit_bytes-a.used_bytes),
  };
}
