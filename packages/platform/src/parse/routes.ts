/**
 * Default-gateway selection. A VPN usually installs its own default route on a tunnel
 * (utun, tun, wg, ppp, ipsec). The VPN's far end rarely answers ping, so Mantis measures
 * the router on the physical interface (Wi-Fi or Ethernet) instead.
 */
export interface DefaultRoute {
  gateway: string;
  iface: string;
  metric?: number;
}

export const isTunnel = (iface: string) => /^(utun|tun|tap|wg|ppp|ipsec|gif|stf|awdl|llw|bridge|anpi|docker|veth|virbr|vmnet|zt|tailscale)/i.test(iface);

/** macOS / BSD `netstat -rn -f inet` rows: "default  10.169.0.1  UGScg  en0". */
export function parseNetstatDefaults(text: string): DefaultRoute[] {
  return text
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => f[0] === 'default' && /^\d+\.\d+\.\d+\.\d+$/.test(f[1] ?? ''))
    .map((f) => ({ gateway: f[1], iface: f[f.length - 1] }));
}

/** Linux /proc/net/route: default routes with their interface and metric. */
export function parseProcRoutes(text: string): DefaultRoute[] {
  return text
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => f[1] === '00000000' && f[2] && f[2] !== '00000000')
    .map((f) => ({
      iface: f[0],
      gateway: [3, 2, 1, 0].map((i) => parseInt(f[2].slice(i * 2, i * 2 + 2), 16)).join('.'),
      metric: Number(f[6]),
    }));
}

/** The router on a physical interface, best metric first; falls back to whatever default exists. */
export function pickRouter(routes: DefaultRoute[]): (DefaultRoute & { vpn?: string }) | undefined {
  const sorted = [...routes].sort((a, b) => (a.metric ?? 0) - (b.metric ?? 0));
  const physical = sorted.find((r) => !isTunnel(r.iface));
  const tunnel = sorted.find((r) => isTunnel(r.iface));
  if (physical) return { ...physical, vpn: tunnel?.iface };
  return sorted[0];
}
