export const extraEngines = [['openvpn','OpenVPN'],['sstp','SSTP'],['l2tp','L2TP/IPsec'],['amneziawg','AmneziaWG'],['ssh','SSH VPN']] as const;
export type ExtraEngine = typeof extraEngines[number][0];
export const isExtraEngine = (value: string): value is ExtraEngine => extraEngines.some(([id]) => id === value);

export type ExtraInputs = {
  host: string; username: string; password: string; psk: string; config: string;
  sshPort: string; hostKey: string; localCidr: string; localIpv6Cidr: string; dns: string;
  remoteTun: string; privateKey: string; auth: 'password' | 'key';
};

export const emptyExtraProfile: ExtraInputs = {
  host:'', username:'', password:'', psk:'', config:'', sshPort:'22', hostKey:'', localCidr:'', localIpv6Cidr:'',
  dns:'', remoteTun:'', privateKey:'', auth:'password',
};

// Only host-only IPv4 or DNS endpoints are supported by the IKEv1 transport.
export function validL2tpArgs(args: readonly string[]): boolean {
  if(args.length!==4)return false;
  const [host,user,password,psk]=args;
  if(host.length>253||!host.split('.').every(part=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(part)))return false;
  if(/^\d+(?:\.\d+){3}$/.test(host)&&host.split('.').some(part=>Number(part)>255||part.length>1&&part.startsWith('0')))return false;
  const literal=(s:string,max:number)=>s.length>0&&s.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(s)&&!!s.trim();
  return literal(user,256)&&literal(password,1024)&&literal(psk,1024);
}

export function extraProfileArgs(engine: ExtraEngine, raw: ExtraInputs): string[] | null {
  const {password} = raw;
  const {host,username,config,sshPort,hostKey,localCidr,localIpv6Cidr,dns,remoteTun,privateKey} =
    Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,v.trim()])) as ExtraInputs;
  if (engine === 'amneziawg') return config && config.length <= 262144 ? [config] : null;
  if (engine === 'openvpn') return config && config.length <= 262144 ? [config,raw.username,password] : null;
  if (engine === 'l2tp') { const args=[host,raw.username,password,raw.psk]; return validL2tpArgs(args)?args:null; }
  if (!host || !username) return null;
  if (engine === 'sstp') return password ? [host,username,password] : null;
  const port = sshPort ? Number(sshPort) : 22;
  const authValue = raw.auth === 'password' ? password : privateKey;
  if (!authValue || !localCidr || !/^SHA256:[+/0-9A-Za-z]{43}$/.test(hostKey) ||
      !/^\d{0,5}$/.test(sshPort) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      (remoteTun && (!/^\d{1,5}$/.test(remoteTun) || Number(remoteTun) > 65534))) return null;
  const model: Record<string,unknown> = {host,username,port,hostKey,localCidr,dns:dns.split(',').map(x=>x.trim()).filter(Boolean)};
  if (localIpv6Cidr) model.localIpv6Cidr = localIpv6Cidr;
  if (remoteTun) model.remoteTun = Number(remoteTun);
  if (raw.auth === 'password') model.password = password;
  else model.privateKey = privateKey;
  return [JSON.stringify(model)];
}
