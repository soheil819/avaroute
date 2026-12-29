export type XrayQrKind = 'profile' | 'subscription';
export type XrayQrPayload = {kind: XrayQrKind; value: string};

const Link = /^(vless|vmess|trojan|ss|socks|socks5|hy2|hysteria2):\/\//;
const NormalizedLink = /^(hy2|hysteria2|masque|anytls|tuic|shadowtls|ssh|wireguard|mieru|mierus|smartdns|tg|naive\+https|naive\+quic|tt|trusttunnel|sq|shadowquic|sudoku|softether|stunnel\+tls|wss|dnst|slipnet|masterdns|stormdns|cottendns|soar):\/\//i;
const Subscription = /^(https?):\/\/(\[[a-fA-F0-9:.]+\]|[a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?(?:[/?][^#\s\\]*)?$/i;
const BadChars = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const Prefix = 'ava-outbound:';
const FullPrefix = 'ava-core:';
export const dnsCarrierKinds = new Set(['dnstt','vaydns','slipstream','masterdns','stormdns','cottendns','soar']);
const protocols = new Set(['vless','vmess','trojan','shadowsocks','socks','hysteria','masque','wireguard']);

// A scan only stages a value for review. Existing native validation still runs before network or storage.
export function classifyXrayQr(raw: unknown): XrayQrPayload | null {
  if (typeof raw !== 'string' || raw.length > 32768 || BadChars.test(raw)) return null;
  let value = raw.trim();
  const sub = value.match(Subscription);
  if (sub && value.length >= 10 && value.length <= 8192 &&
      (!sub[3] || (Number(sub[3]) >= 1 && Number(sub[3]) <= 65535))) {
    value = sub[1].toLowerCase() + value.slice(sub[1].length);
    return {kind:'subscription', value};
  }
  if (value.length >= 10 && !/\s/.test(value)) {
    const scheme = value.match(NormalizedLink);
    if (scheme) return {kind:'profile', value:scheme[1].toLowerCase()+value.slice(scheme[1].length)};
    if (Link.test(value)) return {kind:'profile', value};
  }
  if(value.startsWith(FullPrefix)){
    try{
      const data=JSON.parse(value.slice(FullPrefix.length));
      const first=data?.outbounds?.[0];
      if(!Array.isArray(data?.inbounds)||data.inbounds[0]?.protocol!=='tun'||data.inbounds[0]?.tag!=='vpn'||!protocols.has(first?.protocol))return null;
      // Native validation enforces local editor restrictions before storage/use.
      return {kind:'profile',value:FullPrefix+JSON.stringify(data)};
    }catch{return null;}
  }
  const prefixed = value.startsWith(Prefix);
  if (!prefixed && !value.startsWith('{')) return null;
  try {
    const data = JSON.parse(prefixed ? value.slice(Prefix.length) : value);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (!prefixed && (dnsCarrierKinds.has(data.type) || data.schema === 'whitedns.profile' || dnsCarrierKinds.has(data.transport?.type))) {
      return {kind:'profile',value:JSON.stringify(data)};
    }
    const outbound = prefixed || !data.outbounds ? data :
      Array.isArray(data.outbounds) && data.outbounds.length === 1 ? data.outbounds[0] : null;
    if (!outbound || !protocols.has(outbound.protocol) || !outbound.settings ||
        typeof outbound.settings !== 'object' || Array.isArray(outbound.settings)) return null;
    // Do not import arbitrary full configs or ambiguous chained/auxiliary outbounds.
    if (!prefixed && data.outbounds && Object.keys(data).some(k => k !== 'outbounds')) return null;
    const translated = Prefix + JSON.stringify(outbound);
    return translated.length <= 32768 ? {kind:'profile',value:translated} : null;
  } catch { return null; }
}

export function xrayQrExport(kind: XrayQrKind, raw: string): string | null {
  const match = classifyXrayQr(raw);
  if (!match || match.kind !== kind) return null;
  if (kind === 'profile' && match.value.startsWith(Prefix)) {
    return '{"outbounds":[' + match.value.slice(Prefix.length) + ']}';
  }
  return match.value;
}

export type QrMatrix = {size: number; bits: string};
export function qrDrawing(matrix: QrMatrix): {size: number; d: string} | null {
  const {size, bits} = matrix;
  if (!Number.isInteger(size) || size < 29 || size > 185 ||
      typeof bits !== 'string' || bits.length !== size * size || /[^01]/.test(bits)) return null;
  const rows: string[] = [];
  for (let y=0; y<size; y++) {
    for (let x=0; x<size;) {
      if (bits[y*size+x] === '0') { x++; continue; }
      const start = x++;
      while (x<size && bits[y*size+x] === '1') x++;
      const width = x-start;
      rows.push(`M${start} ${y}h${width}v1h-${width}z`);
    }
  }
  return {size, d:rows.join('')};
}
