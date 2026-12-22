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
export function comparison(start:ServerCounter|null,end:ServerCounter|null,local:number) {
  if(!start||!end||!byteValue(local)||end.at<start.at||end.bytes<start.bytes)return null;
  const server=end.bytes-start.bytes;
  return {server,difference:server-local,percent:local>0?(server-local)/local*100:null};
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
