/** Manual panel totals are never substituted into native/automatic comparisons. */
export type ManualUnit='B'|'MB'|'GB';
export type ManualEntry={from:string;to:string;server:number;sameScope:boolean};
export type PhoneDay={up:number;down:number;samples:number;gaps:number};
const max=Number.MAX_SAFE_INTEGER;
const safe=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
export function manualBytes(input:string,unit:ManualUnit):number|null{
  const scales:Record<ManualUnit,number>={B:0,MB:6,GB:9};
  const scale=scales[unit];if(scale===undefined)return null;
  const normalized=input.trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/٫/g,'.');
  const match=/^(\d{1,16})(?:\.(\d{1,9}))?$/.exec(normalized);
  if(!match)return null;
  const decimals=match[2]??'';
  if(decimals.length>scale)return null;
  // Decimal conversion via a digit string, not multiplication of rounded floats.
  const digits=(match[1]+decimals.padEnd(scale,'0')).replace(/^0+(?=\d)/,'');
  const bytes=Number(digits);
  return safe(bytes)&&bytes<=max?bytes:null;
}
export function datesBetween(from:string,to:string):string[]{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return [];
  const date=new Date(from+'T12:00:00Z'),end=new Date(to+'T12:00:00Z');
  if(!Number.isFinite(date.getTime())||!Number.isFinite(end.getTime())||date.toISOString().slice(0,10)!==from||end.toISOString().slice(0,10)!==to)return [];
  const result:string[]=[];
  while(date<=end&&result.length<61){result.push(date.toISOString().slice(0,10));date.setUTCDate(date.getUTCDate()+1);}
  return result.length<=60?result:[];
}
export function validManualRows(raw:unknown,from:string,to:string):raw is ManualEntry[]{
  if(!Array.isArray(raw))return false;
  const validDays=new Set(datesBetween(from,to)),seen=new Set<string>();
  return raw.every(e=>{
    if(!e||!validDays.has(e.from)||!validDays.has(e.to)||!safe(e.server)||typeof e.sameScope!=='boolean')return false;
    if(e.from!==e.to&&(e.from!==from||e.to!==to))return false;
    const key=e.from+'|'+e.to;if(seen.has(key))return false;seen.add(key);return true;
  });
}
export function comparisonForManual(entry:ManualEntry,phone:ReadonlyMap<string,PhoneDay>):{phone:number;server:number;difference:number;gaps:number}|null{
  if(!entry.sameScope||!safe(entry.server))return null;
  const days=datesBetween(entry.from,entry.to);if(!days.length)return null;
  let total=0,gaps=0;
  for(const d of days){
    const row=phone.get(d);
    // A missing day is unknown, not a zero. An explicit sampled zero is valid.
    if(!row||!safe(row.up)||!safe(row.down)||!safe(row.samples)||row.samples===0||!safe(row.gaps))return null;
    const next=total+row.up+row.down;if(!safe(next))return null;
    total=next;gaps+=row.gaps;
    if(!safe(gaps))return null;
  }
  return {phone:total,server:entry.server,difference:entry.server-total,gaps};
}
