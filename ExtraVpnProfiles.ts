export const extraEngines = [['openvpn','OpenVPN'],['sstp','SSTP'],['amneziawg','AmneziaWG'],['ssh','SSH VPN']] as const;
export type ExtraEngine = typeof extraEngines[number][0];
export const isExtraEngine = (value: string): value is ExtraEngine => extraEngines.some(([id]) => id === value);

export type ExtraInputs = {
  host: string; username: string; password: string; config: string;
  sshPort: string; hostKey: string; localCidr: string; localIpv6Cidr: string; dns: string;
  remoteTun: string; privateKey: string; auth: 'password' | 'key';
};

export const emptyExtraProfile: ExtraInputs = {
  host:'', username:'', password:'', config:'', sshPort:'22', hostKey:'', localCidr:'', localIpv6Cidr:'',
  dns:'', remoteTun:'', privateKey:'', auth:'password',
};

export function extraProfileArgs(engine: ExtraEngine, raw: ExtraInputs): string[] | null {
  const {password} = raw;
  const {host,username,config,sshPort,hostKey,localCidr,localIpv6Cidr,dns,remoteTun,privateKey} =
    Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,v.trim()])) as ExtraInputs;
  if (engine === 'amneziawg') return config && config.length <= 262144 ? [config] : null;
  if (engine === 'openvpn') return config && config.length <= 262144 ? [config,raw.username,password] : null;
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
