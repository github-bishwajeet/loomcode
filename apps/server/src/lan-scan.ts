/**
 * Multi-host LAN discovery for `environment.list`.
 *
 * Protocol: same unauthenticated `GET /__rig/discover` used by mobile Clerk JWT
 * pairing (`apps/mobile/src/discover.ts`). No new wire protocol.
 *
 * Limits (honest):
 * - Probes IPv4 /24 of this Mac's LAN interfaces only — not mDNS, not other subnets.
 * - Default sweep port is Rig's DEFAULT_PORT (4580). Non-standard ports are only
 *   re-probed if already saved in `lan-peers.json` (or passed as known peers).
 * - Overall wall-clock budget is short (~0.8–1.2s) so the orchestrator stays responsive;
 *   a full /24 may not finish — known peers are tried first, then prioritized octets.
 * - Failures are soft: callers should treat a thrown/empty result as "no LAN peers".
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_ID, DEFAULT_PORT, dataDir } from "./config.js";
import { lanHosts } from "./pairing.js";

export type DiscoverPayload = {
  app: string;
  version?: string;
  port?: number;
  name?: string;
  pairingEnabled?: boolean;
  accountUserId?: string | null;
};

export type LanPeerCandidate = {
  host: string;
  port: number;
};

export type LanPeerHit = {
  host: string;
  port: number;
  /** Hostname / display name from discover payload when present. */
  name: string | null;
  online: boolean;
};

export type LanScanOptions = {
  /** Skip these IPs (this Mac's interfaces + loopback). */
  selfHosts: string[];
  /** Ports to try on subnet sweep (known peers keep their own port). */
  sweepPorts?: number[];
  /** Wall-clock budget for the whole scan. */
  budgetMs?: number;
  /** Per-host HTTP probe timeout. */
  probeMs?: number;
  /** Tried first (from disk or inject). */
  knownPeers?: LanPeerCandidate[];
  /** Persist successful hits (default true when using disk store). */
  persist?: boolean;
  /** Override LAN iface enumeration. */
  listLanHosts?: () => string[];
  /** Injectable probe for tests. */
  probeDiscover?: (
    host: string,
    port: number,
    signal: AbortSignal,
  ) => Promise<DiscoverPayload | null>;
};

const PEERS_FILE = () => join(dataDir(), "lan-peers.json");

const DEFAULT_BUDGET_MS = 800;
const REFRESH_BUDGET_MS = 1_200;
const DEFAULT_PROBE_MS = 200;
const BATCH = 16;

type PeersFile = {
  peers: Array<{ host: string; port: number; name?: string; lastSeenAt?: number }>;
};

function isIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    const n = Number(p);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

/** Ordered last-octet candidates for a /24 (nearby first, then full sweep). */
export function subnetHostOrder(ip: string): string[] {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return [];
  const [a, b, c, selfLast] = parts as [number, number, number, number];
  const ordered: number[] = [];
  const push = (last: number) => {
    if (last < 1 || last > 254 || last === selfLast || ordered.includes(last)) return;
    ordered.push(last);
  };
  for (const last of [
    1,
    2,
    50,
    100,
    150,
    200,
    selfLast - 1,
    selfLast + 1,
    selfLast - 2,
    selfLast + 2,
  ]) {
    push(last);
  }
  for (let last = 1; last <= 254; last++) push(last);
  return ordered.map((last) => `${a}.${b}.${c}.${last}`);
}

export function loadKnownLanPeers(): LanPeerCandidate[] {
  try {
    if (!existsSync(PEERS_FILE())) return [];
    const raw = JSON.parse(readFileSync(PEERS_FILE(), "utf8")) as Partial<PeersFile>;
    if (!Array.isArray(raw.peers)) return [];
    const out: LanPeerCandidate[] = [];
    for (const p of raw.peers) {
      if (!p || typeof p.host !== "string" || !isIpv4(p.host)) continue;
      const port = typeof p.port === "number" ? p.port : DEFAULT_PORT;
      if (port < 1 || port > 65_535) continue;
      out.push({ host: p.host, port });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveKnownLanPeers(hits: LanPeerHit[]): void {
  try {
    mkdirSync(dataDir(), { recursive: true });
    const prev = loadKnownLanPeers();
    const map = new Map<
      string,
      { host: string; port: number; name?: string; lastSeenAt?: number }
    >();
    for (const p of prev) map.set(`${p.host}:${p.port}`, { ...p });
    const now = Date.now();
    for (const h of hits) {
      if (!h.online) continue;
      map.set(`${h.host}:${h.port}`, {
        host: h.host,
        port: h.port,
        name: h.name ?? undefined,
        lastSeenAt: now,
      });
    }
    const peers = [...map.values()].slice(0, 64);
    writeFileSync(PEERS_FILE(), `${JSON.stringify({ peers }, null, 2)}\n`);
  } catch {
    // Persist is best-effort — never fail the scan.
  }
}

export async function probeRigDiscover(
  host: string,
  port: number,
  signal: AbortSignal,
): Promise<DiscoverPayload | null> {
  try {
    const res = await fetch(`http://${host}:${port}/__rig/discover`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as DiscoverPayload;
    if (data?.app !== APP_ID) return null;
    return data;
  } catch {
    return null;
  }
}

function peerKey(host: string, port: number) {
  return `${host}:${port}`;
}

export function lanEnvironmentId(host: string, port: number): string {
  return `lan:${host}:${port}`;
}

export function budgetForRefresh(refresh: boolean): number {
  return refresh ? REFRESH_BUDGET_MS : DEFAULT_BUDGET_MS;
}

/**
 * Probe known peers + a budgeted /24 sweep for other Rig hosts.
 * Returns online hits and offline known peers (online: false).
 */
export async function scanLanPeers(opts: LanScanOptions): Promise<LanPeerHit[]> {
  const self = new Set(opts.selfHosts.filter(Boolean));
  self.add("127.0.0.1");
  self.add("::1");
  self.add("localhost");

  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS;
  const probeMs = opts.probeMs ?? DEFAULT_PROBE_MS;
  const sweepPorts = opts.sweepPorts?.length ? opts.sweepPorts : [DEFAULT_PORT];
  const probe = opts.probeDiscover ?? probeRigDiscover;
  const listHosts = opts.listLanHosts ?? lanHosts;
  const started = Date.now();
  const remaining = () => Math.max(0, budgetMs - (Date.now() - started));

  const known = opts.knownPeers ?? loadKnownLanPeers();
  const hits = new Map<string, LanPeerHit>();
  const probedKnown = new Set<string>();

  const runProbe = async (host: string, port: number): Promise<LanPeerHit | null> => {
    if (self.has(host)) return null;
    const left = remaining();
    if (left < 20) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(probeMs, left));
    try {
      const info = await probe(host, port, ctrl.signal);
      if (!info) return { host, port, name: null, online: false };
      const listenPort =
        typeof info.port === "number" && info.port >= 1 && info.port <= 65_535 ? info.port : port;
      return {
        host,
        port: listenPort,
        name: typeof info.name === "string" && info.name.trim() ? info.name.trim() : null,
        online: true,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  // 1) Known peers first (include offline as online:false).
  for (let i = 0; i < known.length && remaining() >= 20; i += BATCH) {
    const slice = known.slice(i, i + BATCH).filter((p) => !self.has(p.host));
    const results = await Promise.all(
      slice.map(async (p) => {
        probedKnown.add(peerKey(p.host, p.port));
        return runProbe(p.host, p.port);
      }),
    );
    for (let j = 0; j < results.length; j++) {
      const hit = results[j];
      const cand = slice[j]!;
      if (hit?.online) {
        hits.set(peerKey(hit.host, hit.port), hit);
      } else {
        hits.set(peerKey(cand.host, cand.port), {
          host: cand.host,
          port: cand.port,
          name: null,
          online: false,
        });
      }
    }
  }

  // 2) Budgeted /24 sweep on common Rig ports.
  const ifaces = (() => {
    try {
      return listHosts().filter(isIpv4);
    } catch {
      return [];
    }
  })();

  const candidates: LanPeerCandidate[] = [];
  const seenCand = new Set<string>();
  for (const iface of ifaces) {
    for (const host of subnetHostOrder(iface)) {
      if (self.has(host)) continue;
      for (const port of sweepPorts) {
        const key = peerKey(host, port);
        if (seenCand.has(key) || probedKnown.has(key) || hits.has(key)) continue;
        seenCand.add(key);
        candidates.push({ host, port });
      }
    }
  }

  for (let i = 0; i < candidates.length && remaining() >= 20; i += BATCH) {
    const slice = candidates.slice(i, i + BATCH);
    const results = await Promise.all(slice.map((p) => runProbe(p.host, p.port)));
    for (const hit of results) {
      if (hit?.online) hits.set(peerKey(hit.host, hit.port), hit);
    }
  }

  const out = [...hits.values()].sort((a, b) =>
    a.host === b.host ? a.port - b.port : a.host.localeCompare(b.host),
  );

  if (opts.persist !== false) {
    saveKnownLanPeers(out);
  }

  return out;
}
