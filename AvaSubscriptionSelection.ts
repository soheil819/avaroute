import {validL2tpArgs} from './ExtraVpnProfiles';

export type SubscriptionNativeEngine =
  'mmdssh' | 'anyconnect' | 'sstp' | 'l2tp' | 'ikev2' | 'wireguard' | 'amneziawg' | 'openvpn';

export type SubscriptionSelectionEngine = 'xray' | SubscriptionNativeEngine;

export type SubscriptionSelectionRow = {
  name: string;
  kind: string;
  profile: string | null;
  nativeConfig?: string | null;
};

type CurrentSelection = {
  index?: number | null;
  profile?: string | null;
  row?: SubscriptionSelectionRow | null;
  engine?: SubscriptionSelectionEngine | null;
};

export function subscriptionNativeEngine(row: SubscriptionSelectionRow): SubscriptionNativeEngine | null {
  switch (row.kind) {
    case 'SSH': return 'mmdssh';
    case 'OpenConnect': return 'anyconnect';
    case 'SSTP':
    case 'SoftEther (SSTP)': return 'sstp';
    case 'L2TP/IPsec': return 'l2tp';
    case 'IKEv2': return 'ikev2';
    case 'WireGuard': return 'wireguard';
    case 'AmneziaWG': return 'amneziawg';
    case 'OpenVPN TCP':
    case 'OpenVPN UDP': return 'openvpn';
    default: return null;
  }
}

export function parseSubscriptionNativeArgs(row: SubscriptionSelectionRow): string[] | null {
  const engine = subscriptionNativeEngine(row);
  if (!engine || !row.nativeConfig) return null;
  let args: unknown;
  try { args = JSON.parse(row.nativeConfig); } catch { return null; }
  const size = engine === 'wireguard' || engine === 'amneziawg' ? 1 :
    engine === 'ikev2' || engine === 'mmdssh' || engine === 'l2tp' ? 4 : 3;
  if (!Array.isArray(args) || args.length !== size ||
      !args.every((value): value is string => typeof value === 'string' && !value.includes('\0'))) return null;
  if (!args[0].trim()) return null;
  // OpenVPN may use certificate-only auth or prompt for credentials later.
  if (engine !== 'openvpn' && args.some(value => !value.trim())) return null;
  if (engine === 'l2tp' && !validL2tpArgs(args)) return null;
  if (engine === 'mmdssh' && (!/^\d+$/.test(args[1]) || Number(args[1]) < 1 || Number(args[1]) > 65535)) return null;
  return args;
}

const legacyL2tpKind = (kind: string) => /^l2tp(?:[\s/+-]*ipsec)?$/i.test(kind.trim());

export const wrapperSubscriptionKind = (kind: string) =>
  ['WS','WSS','WSTUNNEL','STUNNEL','STUNNEL+TLS','STEALTH'].includes(kind.toUpperCase());

// Keep newly advertised server protocols visible without making incomplete
// or unsupported rows selectable. The normal selector remains fail-closed.
export const extendedSubscriptionKind = (kind: string) =>
  ['MIERU','TRUSTTUNNEL','SHADOWQUIC','SUDOKU','NAIVE','WS','WSS','WSTUNNEL','STUNNEL+TLS','STUNNEL','STEALTH','SOFTETHER','SOFTETHER (SSTP)','MTPROTO','SMARTDNS','PPTP','DNSTT','VAYDNS','SLIPSTREAM','MASTERDNS','STORMDNS','COTTENDNS','SOAR','DNS TUNNEL'].includes(kind.toUpperCase());

export function subscriptionRowsForDisplay<Row extends SubscriptionSelectionRow>(
  rows: readonly Row[],
  capabilities: Partial<Record<SubscriptionSelectionEngine, boolean>>,
  picker: boolean,
): {row: Row; i: number}[] {
  return rows.map((row,i)=>({row,i})).filter(({row}) =>
    picker ? selectSubscriptionDefault([row], capabilities) !== null || extendedSubscriptionKind(row.kind) :
      (!legacyL2tpKind(row.kind) || !row.profile && (!row.nativeConfig || !!parseSubscriptionNativeArgs(row))));
}

export function selectSubscriptionDefault<Row extends SubscriptionSelectionRow>(
  rows: readonly Row[],
  capabilities: Partial<Record<SubscriptionSelectionEngine, boolean>>,
  current?: CurrentSelection,
): { index: number; row: Row; engine: SubscriptionSelectionEngine } | null {
  type Selection = { index: number; row: Row; engine: SubscriptionSelectionEngine };
  let firstXray: Selection | null = null;
  let firstNative: Selection | null = null;
  let sameProfile: Selection | null = null;
  let sameRow: Selection | null = null;
  let sameIndex: Selection | null = null;

  rows.forEach((row, index) => {
    if (legacyL2tpKind(row.kind) && (row.kind!=='L2TP/IPsec'||row.profile)) return;
    if (wrapperSubscriptionKind(row.kind) && !((row.kind==='STUNNEL+TLS' && /^stunnel\+tls:\/\//i.test(row.profile ?? '')) || (row.kind==='WSTUNNEL' && /^wss:\/\//i.test(row.profile ?? '')))) return;
    if (['DNSTT','VAYDNS','SLIPSTREAM','MASTERDNS','STORMDNS','COTTENDNS','SOAR','DNS TUNNEL'].includes(row.kind.toUpperCase()) &&
      !/^dnst:\/\//i.test(row.profile ?? '')) return;
    const nativeEngine = subscriptionNativeEngine(row);
    const engine = nativeEngine
      ? capabilities[nativeEngine] && parseSubscriptionNativeArgs(row) ? nativeEngine : null
      // Only the subscription parser sets profile for validated Xray rows.
      : row.kind !== 'INFO' && capabilities.xray && row.profile?.trim() ? 'xray' : null;
    if (!engine) return;
    const candidate: Selection = { index, row, engine };
    if (engine === 'xray') firstXray ??= candidate;
    else firstNative ??= candidate;
    if (!current || (current.engine && current.engine !== engine)) return;
    if (current.row && (row === current.row || (row.kind === current.row.kind &&
      row.profile === current.row.profile && row.nativeConfig === current.row.nativeConfig))) {
      if (!sameRow || index === current.index) sameRow = candidate;
    }
    if (current.profile && row.profile === current.profile && (!sameProfile || index === current.index)) {
      sameProfile = candidate;
    }
    if (!current.row && !current.profile && index === current.index) sameIndex = candidate;
  });

  return sameRow ?? sameProfile ?? sameIndex ?? firstXray ?? firstNative;
}
