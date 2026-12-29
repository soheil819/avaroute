/** Resolver settings are explicitly separate from other local profile changes.
 * The native parser enforces each engine's supported literal/DoH/DoT syntax. */
export type DnsResolverDraft={kind:string;text:string;transport:'auto'|'udp'|'tcp';dirty:boolean;transportDirty:boolean};
const kinds=new Set(['dnstt','vaydns','slipstream','masterdns','stormdns','cottendns','soar']);
export function dnsResolverDraft(value:string):DnsResolverDraft|undefined {
  try{
    const json=JSON.parse(value);
    const kind=json?.transport?.type;
    if(!kinds.has(kind)||!Array.isArray(json?.resolvers)||!json.resolvers.every((v:unknown)=>typeof v==='string'))return undefined;
    const transport=kind==="soar"?json.transport.soar?.transport:json.transport.options?.RESOLVER_TRANSPORT;
    return {kind,text:json.resolvers.join(', '),transport:transport==='udp'||transport==='tcp'?transport:(kind==='masterdns'||kind==='stormdns'?'udp':'auto'),dirty:false,transportDirty:false};
  }catch{return undefined;}
}
export function applyDnsResolverDraft(value:string,draft?:DnsResolverDraft):string{
  if(!draft||!draft.dirty&&!draft.transportDirty)return value;
  const json=JSON.parse(value);
  if(json?.transport?.type!==draft.kind)throw new Error('DNS profile changed');
  if(draft.dirty)json.resolvers=Array.from(new Set(draft.text.split(/[\s,]+/).filter(Boolean)));
  if(draft.transportDirty){
    if(['cottendns','masterdns','stormdns'].includes(draft.kind))json.transport.options={...json.transport.options,RESOLVER_TRANSPORT:draft.transport};
    if(draft.kind==='soar')json.transport.soar={...json.transport.soar,transport:draft.transport};
  }
  return JSON.stringify(json,null,2);
}
