import { promises as fs } from 'node:fs';
import { asArray, cached, parseNetstatDefaults, parseProcRoutes, pickRouter, powershellJson, run, type DefaultRoute } from '@mantis/platform';

export interface Router {
  ip: string;
  iface: string;
  /** Set when a VPN tunnel also has a default route; Mantis pings the physical router instead. */
  vpn?: string;
}

/**
 * Finds the router on the physical network (Wi-Fi or Ethernet). A VPN's default route is skipped,
 * because the far end of a tunnel rarely answers ping. Only this router is pinged — nothing on the internet.
 */
export const defaultGateway = cached(60_000, async (): Promise<Router | undefined> => {
  try {
    let routes: DefaultRoute[] = [];
    if (process.platform === 'linux') {
      routes = parseProcRoutes(await fs.readFile('/proc/net/route', 'utf8'));
    } else if (process.platform === 'darwin') {
      routes = parseNetstatDefaults(await run('netstat', ['-rn', '-f', 'inet'], 3000));
    } else {
      const rows = asArray(await powershellJson<any>(
        "Get-NetRoute -DestinationPrefix '0.0.0.0/0' | ForEach-Object { $a = Get-NetAdapter -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue; [pscustomobject]@{gw=$_.NextHop;iface=$_.InterfaceAlias;metric=($_.RouteMetric + $_.InterfaceMetric);hw=[bool]$a.HardwareInterface} } | ConvertTo-Json -Compress",
        6000,
      ));
      // On Windows the adapter itself says whether it is real hardware; VPN adapters are not.
      routes = rows.filter((r: any) => r.gw && r.gw !== '0.0.0.0').map((r: any) => ({ gateway: r.gw, iface: r.hw ? String(r.iface) : `tun:${r.iface}`, metric: Number(r.metric) }));
    }
    const r = pickRouter(routes);
    return r ? { ip: r.gateway, iface: r.iface.replace(/^tun:/, ''), vpn: r.vpn?.replace(/^tun:/, '') } : undefined;
  } catch {
    return undefined;
  }
});

/**
 * One ICMP echo to the gateway using the OS ping tool.
 * 'no-tool' means ping could not run at all — that is not packet loss.
 */
export async function pingMs(host: string): Promise<number | 'lost' | 'no-tool'> {
  const args = process.platform === 'win32' ? ['-n', '1', '-w', '1000', host] : process.platform === 'darwin' ? ['-c', '1', '-t', '1', host] : ['-c', '1', '-W', '1', host];
  try {
    const out = await run('ping', args, 2500);
    const m = out.match(/time[=<]\s*([\d.]+)\s*ms/i);
    return m ? Number(m[1]) : 'lost';
  } catch (e) {
    const code = (e as { code?: string | number }).code;
    return code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' ? 'no-tool' : 'lost';
  }
}

/** TCP connection counts by state from the OS netstat (all three OSes ship it). */
export const connectionCounts = cached(5000, async (): Promise<{ established: number; listening: number; total: number } | undefined> => {
  try {
    if (process.platform === 'linux') {
      let est = 0, lis = 0, total = 0;
      for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
        const rows = (await fs.readFile(f, 'utf8').catch(() => '')).split('\n').slice(1).filter(Boolean);
        for (const r of rows) {
          const st = r.trim().split(/\s+/)[3];
          total++;
          if (st === '01') est++;
          if (st === '0A') lis++;
        }
      }
      return { established: est, listening: lis, total };
    }
    const out = await run('netstat', process.platform === 'win32' ? ['-an', '-p', 'TCP'] : ['-an', '-p', 'tcp'], 5000);
    const lines = out.split('\n').filter((l) => /tcp/i.test(l));
    return {
      established: lines.filter((l) => /ESTABLISHED/i.test(l)).length,
      listening: lines.filter((l) => /LISTEN/i.test(l)).length,
      total: lines.length,
    };
  } catch {
    return undefined;
  }
});
