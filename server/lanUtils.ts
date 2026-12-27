import type { NetworkInterfaceInfo } from 'node:os';

/** Strips the IPv4-mapped IPv6 prefix that Node reports for IPv4 peers. */
export function normalizeRemoteAddress(address: string | undefined | null): string {
  if (!address) return '';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

export function isLoopbackAddress(address: string | undefined | null): boolean {
  const ip = normalizeRemoteAddress(address);
  return ip === '::1' || ip.startsWith('127.');
}

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? nums : null;
}

/**
 * True for addresses that can only belong to the same local network:
 * RFC 1918, link-local, CGNAT-free private ranges and IPv6 ULA/link-local.
 */
export function isPrivateNetworkAddress(address: string | undefined | null): boolean {
  const ip = normalizeRemoteAddress(address).toLowerCase();
  if (!ip) return false;
  const o = ipv4Octets(ip);
  if (o) {
    return (
      o[0] === 10 ||
      (o[0] === 172 && o[1] >= 16 && o[1] <= 31) ||
      (o[0] === 192 && o[1] === 168) ||
      (o[0] === 169 && o[1] === 254)
    );
  }
  return /^fe[89ab][0-9a-f]:/.test(ip) || /^f[cd][0-9a-f]{2}:/.test(ip);
}

export function isLocalNetworkPeer(address: string | undefined | null): boolean {
  return isLoopbackAddress(address) || isPrivateNetworkAddress(address);
}

export interface LanAddress {
  address: string;
  interface: string;
}

/** IPv4 addresses other devices on the same network can reach, preferred order first. */
export function listLanAddresses(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>
): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      if (!isPrivateNetworkAddress(info.address)) continue;
      out.push({ address: info.address, interface: name });
    }
  }
  // Home routers almost always hand out 192.168.x.x; virtual adapters
  // (Docker, VPNs) tend to use 172.x / 10.x, so list 192.168 first. But
  // VirtualBox/VMware/Hyper-V host-only adapters ALSO use 192.168.x.x, and
  // the pairing QR encodes the first address — if a virtual adapter wins,
  // the QR points at a network the phone is not on (yet it still opens on
  // the PC itself, which masks the problem). Deprioritise known virtual
  // interface names regardless of the address range.
  const virtualName =
    /virtual|vmware|vbox|hyper-?v|vethernet|docker|wsl|tailscale|zerotier|hamachi|\btap\b|\btun\b|vpn|host-?only|loopback/i;
  const rank = (a: LanAddress) =>
    (virtualName.test(a.interface) ? 10 : 0) +
    // A host ending in .1 is usually the gateway or a virtual host adapter
    // (VMware VMnet gives the host .1), rarely the PC itself on the home LAN.
    (a.address.endsWith('.1') ? 3 : 0) +
    (a.address.startsWith('192.168.') ? 0 : a.address.startsWith('10.') ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b));
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Safe single-segment file name: no paths, control chars or reserved characters. */
export function sanitizeTransferName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').normalize('NFC');
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 180);
  return cleaned || 'arquivo';
}

/** RFC 6266 / 5987 attachment header that keeps accented names intact. */
export function contentDispositionAttachment(name: string): string {
  const safe = sanitizeTransferName(name);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

export function formatTransferSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[i]}`;
}
