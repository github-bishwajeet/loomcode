import * as Network from "expo-network";
import type { DiscoverInfo } from "./types";

const DEFAULT_PORT = 4580;
const PROBE_MS = 350;

function subnetHosts(ip: string): string[] {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return [];
  const [a, b, c] = parts as [number, number, number, number];
  // Prefer .1 (routers often) and nearby; then sweep the /24.
  const ordered: number[] = [];
  for (const last of [1, 2, 50, 100, 150, 200]) ordered.push(last);
  for (let last = 1; last <= 254; last++) if (!ordered.includes(last)) ordered.push(last);
  return ordered.map((last) => `${a}.${b}.${c}.${last}`);
}

async function probe(host: string, port: number): Promise<DiscoverInfo | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_MS);
  try {
    const res = await fetch(`http://${host}:${port}/__rig/discover`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as DiscoverInfo;
    if (data?.app !== "rigcode") return null;
    return { ...data, port: data.port || port };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Scan the local /24 for a Rig desktop linked to `accountUserId`.
 * Returns the first match (host + discover payload).
 */
export async function findDesktopForAccount(
  accountUserId: string,
  opts?: { port?: number; onProgress?: (msg: string) => void },
): Promise<{ host: string; info: DiscoverInfo } | null> {
  const port = opts?.port ?? DEFAULT_PORT;
  const ip = await Network.getIpAddressAsync().catch(() => null);
  if (!ip || ip === "0.0.0.0") {
    opts?.onProgress?.("Couldn't read this phone's Wi‑Fi address.");
    return null;
  }
  opts?.onProgress?.(`Scanning ${ip.replace(/\.\d+$/, ".*")}…`);
  const hosts = subnetHosts(ip).filter((h) => h !== ip);
  // Probe in small parallel batches so Expo Go stays responsive.
  const batch = 24;
  for (let i = 0; i < hosts.length; i += batch) {
    const slice = hosts.slice(i, i + batch);
    const results = await Promise.all(slice.map((h) => probe(h, port)));
    for (let j = 0; j < results.length; j++) {
      const info = results[j];
      const host = slice[j]!;
      if (!info?.pairingEnabled) continue;
      if (info.accountUserId && info.accountUserId === accountUserId) {
        opts?.onProgress?.(`Found ${info.name}`);
        return { host, info };
      }
    }
  }
  return null;
}
