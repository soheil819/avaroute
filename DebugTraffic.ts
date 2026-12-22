/** Cumulative native counter math. Never integrate speed or substitute device-wide bytes. */
export type Counter = {upBytes:number;downBytes:number;at:number;session:string};
export type ServerCounter = {bytes:number;at:number};
export const byteValue=(value:unknown):value is number =>
  typeof value==='number' && Number.isSafeInteger(value) && value>=0;

export function nativeCounter(value:unknown, peer=false):Counter|null {
  if(!value||typeof value!=='object')return null;
  const r=value as Record<string,unknown>;
  const up=peer?r.txBytes:r.upBytes, down=peer?r.rxBytes:r.downBytes;
  if(!byteValue(up)||!byteValue(down)||!byteValue(r.at)||typeof r.session!=='string'||!r.session||r.session==='0')return null;
  if(peer && !((typeof r.latestHandshakeMs==='number')&&r.latestHandshakeMs>0))return null;
  return {upBytes:up,downBytes:down,at:r.at,session:r.session};
}
export function localDelta(start:Counter,end:Counter) {
  if(start.session!==end.session||end.at<start.at||end.upBytes<start.upBytes||end.downBytes<start.downBytes||
    end.at===start.at&&(end.upBytes!==start.upBytes||end.downBytes!==start.downBytes))return null;
  const up=end.upBytes-start.upBytes,down=end.downBytes-start.downBytes;
  return Number.isSafeInteger(up+down)?{up,down,total:up+down,elapsedMs:end.at-start.at}:null;
}
/** Signed difference relative to phone bytes in the same measured period.
 * A zero/unknown denominator cannot produce a percentage, even if server is also zero.
 */
export function trafficPercent(phone:unknown,server:unknown):number|null {
  if(!byteValue(phone)||!byteValue(server)||phone===0)return null;
  return (server-phone)/phone*100;
}
export function formatTrafficPercent(percent:number|null):string {
  if(percent===null||!Number.isFinite(percent))return '—';
  if(percent===0)return '0.00%';
  const sign=percent>0?'+':'−';
  const magnitude=Math.abs(percent);
  return sign+(magnitude<.01?'<0.01':magnitude.toFixed(2))+'%';
}
export function comparison(start:ServerCounter|null,end:ServerCounter|null,local:number) {
  if(!start||!end||!byteValue(local)||!byteValue(start.bytes)||!byteValue(end.bytes)||end.at<start.at||end.bytes<start.bytes)return null;
  const server=end.bytes-start.bytes;
  return {server,difference:server-local,percent:trafficPercent(local,server)};
}
export function manualBytes(input:string):number|null {
  const clean=input.trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632));
  if(!/^\d{1,16}$/.test(clean))return null;
  const n=Number(clean);
  return byteValue(n)?n:null;
}
export function serverHeaderBytes(raw:string|null):number|null {
  const values:Record<string,number>={};
  for(const field of (raw||'').split(';')){
    const match=/^\s*(upload|download)\s*=\s*(\d{1,16})\s*$/.exec(field);
    if(!match)continue;
    const value=Number(match[2]);if(!byteValue(value)||match[1] in values)return null;
    values[match[1]]=value;
  }
  return byteValue(values.upload)&&byteValue(values.download)&&byteValue(values.upload+values.download)?values.upload+values.download:null;
}

export type ServerReadError = 'no-account'|'no-usage'|'network'|'tls'|'rejected'|'unavailable';
export type ServerRead = {counter:ServerCounter;error:null}|{counter:null;error:ServerReadError};
const transientCodes=new Set(['E_SUB_NETWORK','E_AVA_BUSY','E_AVA_REQUEST','E_SUB_HTTP']);
/** A fresh observation only. Do not substitute cached plan totals or silently invent zero. */
export async function freshServerCounter(
  read:()=>Promise<unknown>, wait:(ms:number)=>Promise<unknown>,
  now:()=>number=Date.now,
):Promise<ServerRead>{
  let error:ServerReadError='unavailable';
  for(let attempt=0;attempt<2;attempt++){
    try{
      const bytes=await read();
      if(byteValue(bytes))return {counter:{bytes,at:now()},error:null};
      error='no-usage';
    }catch(reason){
      const code=typeof reason==='object'&&reason!==null?(reason as {code?:unknown}).code:null;
      if(code==='E_SUB_TLS')return {counter:null,error:'tls'};
      if(code==='E_DEBUG_BRIDGE')return {counter:null,error:'unavailable'};
      if(typeof code!=='string'||!transientCodes.has(code))return {counter:null,error:'rejected'};
      error='network';
    }
    if(attempt===0)await wait(1200);
  }
  return {counter:null,error};
}
