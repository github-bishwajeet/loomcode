import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  EnvironmentListResult,
  HostServiceResult,
  HostServiceStatus,
  RelayEndpoint,
  RelayEndpointSource,
  RelayRegisterResult,
  RelayStatus,
  RelayStatusResult,
  RemoteEnvironment,
} from "@rigcode/contracts";
import { dataDir, DEFAULT_PORT } from "./config.js";
import { findBinary, runQuick } from "./agents/detect.js";
import {
  budgetForRefresh,
  lanEnvironmentId,
  scanLanPeers,
  type LanPeerHit,
  type LanScanOptions,
} from "./lan-scan.js";
import { lanHosts } from "./pairing.js";

export {
  DAEMON_LABEL,
  DAEMON_PLIST_NAME,
  DAEMON_SYSTEMD_UNIT,
  hostDaemon,
  hostDaemonGenerate,
  hostDaemonInstall,
  resolveDaemonProgram,
  type HostDaemonExec,
  type HostDaemonFs,
  type HostDaemonOptions,
  type HostDaemonPlatform,
} from "./host-daemon.js";

export type HostServiceContext = {
  port: number;
  bindHost: string;
};

export type EnvironmentListContext = {
  port: number;
  bindHost: string;
};

/** Injectable LAN scan — tests pass fixtures; production uses `/__rig/discover` sweep. */
export type LanScanFn = (opts: {
  selfHosts: string[];
  budgetMs: number;
  sweepPorts: number[];
}) => Promise<LanPeerHit[]>;

/** Process start — used as `updatedAt` while this HTTP server is the host. */
const processStartedAt = Date.now();

function isLoopbackBind(bindHost: string): boolean {
  return bindHost === "127.0.0.1" || bindHost === "::1" || bindHost === "localhost";
}

function httpBase(host: string, port: number): string {
  return `http://${host}:${port}`;
}

function safeLanHosts(listHosts: () => string[] = lanHosts): string[] {
  try {
    return listHosts();
  } catch {
    return [];
  }
}

function hostEndpoints(
  port: number,
  bindHost: string,
  listHosts: () => string[] = lanHosts,
): HostServiceStatus["endpoints"] {
  if (port <= 0) return [];
  const endpoints: HostServiceStatus["endpoints"] = [
    { label: "Localhost", url: httpBase("127.0.0.1", port) },
  ];
  if (!isLoopbackBind(bindHost)) {
    for (const ip of safeLanHosts(listHosts)) {
      endpoints.push({ label: "LAN", url: httpBase(ip, port) });
    }
  }
  return endpoints;
}

export type HostServiceOptions = {
  refresh?: boolean;
  /** Override for tests / restricted environments. */
  lanHosts?: () => string[];
};

function hostStatus(ctx: HostServiceContext, listHosts?: () => string[]): HostServiceStatus {
  if (ctx.port <= 0) {
    return {
      state: "stopped",
      detail: "Rig HTTP server is not listening.",
      updatedAt: null,
      endpoints: [],
    };
  }
  const lan = !isLoopbackBind(ctx.bindHost);
  const detail = lan
    ? `Rig is listening on ${ctx.bindHost}:${ctx.port} (LAN reachable).`
    : `Rig is listening on localhost:${ctx.port}.`;
  return {
    state: "running",
    detail,
    updatedAt: processStartedAt,
    endpoints: hostEndpoints(ctx.port, ctx.bindHost, listHosts),
  };
}

/** Local host status for this Rig server process (not a separate always-on daemon). */
export function hostService(ctx: HostServiceContext, opts: HostServiceOptions = {}): HostServiceResult {
  void opts.refresh;
  return {
    status: hostStatus(ctx, opts.lanHosts),
    implemented: true,
  };
}

export type TailscaleProbe = () => Promise<{ host: string; online: boolean } | null>;

type TailscaleStatusJson = {
  BackendState?: string;
  Self?: {
    HostName?: string;
    TailscaleIPs?: string[];
    Online?: boolean;
  };
};

/** Best-effort Tailscale IPv4 via CLI. Returns null when missing or offline — never throws. */
export async function probeTailscale(): Promise<{ host: string; online: boolean } | null> {
  const bin = findBinary(["tailscale"]);
  if (!bin) return null;
  const r = await runQuick(bin, ["status", "--json"], 4_000);
  if (!r.ok && !r.stdout.trim()) return null;
  try {
    const json = JSON.parse(r.stdout) as TailscaleStatusJson;
    const ips = json.Self?.TailscaleIPs ?? [];
    const host = ips.find((ip) => !ip.includes(":")) ?? ips[0];
    if (!host) return null;
    const backend = json.BackendState ?? "";
    const online =
      json.Self?.Online === true || backend === "Running" || (r.ok && Boolean(host));
    return { host, online };
  } catch {
    return null;
  }
}

function localEnvironment(ctx: EnvironmentListContext): RemoteEnvironment | null {
  if (ctx.port <= 0) return null;
  const host = ctx.bindHost === "0.0.0.0" || ctx.bindHost === "::" ? "127.0.0.1" : ctx.bindHost;
  return {
    id: "local",
    label: "This Mac",
    kind: "local",
    host,
    port: ctx.port,
    isCurrent: true,
    online: true,
  };
}

export type ListEnvironmentsOptions = {
  /** Slightly larger LAN scan budget when the client asked to refresh. */
  refresh?: boolean;
  probeTailscale?: TailscaleProbe;
  /** Override multi-host LAN probe (tests / restricted hosts). */
  scanLan?: LanScanFn;
  /** Extra LanScanOptions (known peers, probe inject, persist). */
  lanScanOptions?: Omit<LanScanOptions, "selfHosts" | "budgetMs" | "sweepPorts">;
  /** Override relay discovery (tests). */
  resolveRelay?: () => Promise<RelayResolution>;
};

function selfLanHosts(ctx: EnvironmentListContext, listHosts: () => string[] = lanHosts): string[] {
  const hosts = new Set<string>(["127.0.0.1", "::1", "localhost"]);
  if (ctx.bindHost && ctx.bindHost !== "0.0.0.0" && ctx.bindHost !== "::") {
    hosts.add(ctx.bindHost);
  }
  try {
    for (const ip of listHosts()) hosts.add(ip);
  } catch {
    // ignore
  }
  return [...hosts];
}

function lanEnvironmentsFromHits(hits: LanPeerHit[]): RemoteEnvironment[] {
  return hits.map((h) => ({
    id: lanEnvironmentId(h.host, h.port),
    label: h.name?.trim() || `LAN ${h.host}`,
    kind: "lan" as const,
    host: h.host,
    port: h.port,
    isCurrent: false,
    online: h.online,
  }));
}

/**
 * Environments reachable from this Rig process.
 * Always includes local when listening; adds Tailscale when the CLI reports an IP;
 * probes the LAN for other Rig hosts via `/__rig/discover` (same as mobile) under a
 * short timeout budget — see `lan-scan.ts` for limits; adds `kind: "relay"` when
 * `~/.rigcode/relay.json` or Tailscale Funnel/Serve exposes a URL.
 * Fail soft: scan / relay probe errors omit those entries.
 */
export async function listEnvironments(
  ctx: EnvironmentListContext,
  opts: ListEnvironmentsOptions = {},
): Promise<EnvironmentListResult> {
  const environments: RemoteEnvironment[] = [];
  const local = localEnvironment(ctx);
  if (local) environments.push(local);

  const probe = opts.probeTailscale ?? probeTailscale;
  const ts = await probe();
  if (ts && ctx.port > 0) {
    environments.push({
      id: "tailscale",
      label: "Tailscale",
      kind: "tailscale",
      host: ts.host,
      port: ctx.port,
      isCurrent: false,
      online: ts.online,
    });
  }

  if (ctx.port > 0) {
    try {
      const sweepPorts = [...new Set([DEFAULT_PORT, ctx.port].filter((p) => p > 0))];
      const budgetMs = budgetForRefresh(Boolean(opts.refresh));
      const selfHosts = selfLanHosts(ctx, opts.lanScanOptions?.listLanHosts);
      // Under Vitest, skip the real /24 HTTP sweep unless the test injects scanLan or
      // lanScanOptions — keeps orchestrator suites fast and offline-friendly.
      const skipDefaultScan = Boolean(process.env.VITEST) && !opts.scanLan && !opts.lanScanOptions;
      const scan: LanScanFn =
        opts.scanLan ??
        (skipDefaultScan
          ? async () => []
          : (args) =>
              scanLanPeers({
                ...opts.lanScanOptions,
                selfHosts: args.selfHosts,
                budgetMs: args.budgetMs,
                sweepPorts: args.sweepPorts,
              }));
      const hits = await scan({ selfHosts, budgetMs, sweepPorts });
      environments.push(...lanEnvironmentsFromHits(hits));
    } catch {
      // Soft-fail: local (+ Tailscale) only.
    }
  }

  try {
    const resolve = opts.resolveRelay ?? resolveRelayEndpoints;
    const relay = await resolve();
    environments.push(...relayEnvironmentsFromEndpoints(relay.endpoints));
  } catch {
    // Soft-fail: omit relay envs.
  }

  return {
    environments,
    implemented: true,
  };
}

// ---------- Relay discovery (config file + Tailscale Funnel/Serve; no hosted Connect) ----------

const RELAY_UNAVAILABLE_DETAIL =
  "No relay endpoint configured or detected. Add ~/.rigcode/relay.json with { \"url\", \"token\"? }, " +
  "or enable Tailscale Funnel/Serve. A Rig-hosted public Connect service is not available yet.";

/** Optional override path for `relay.json` (tests). */
let relayFileOverride: string | null = null;

/**
 * Default `relay.json` path.
 * Under Vitest without `RIG_DATA_DIR` / explicit override, point at a non-existent
 * path so developer machines with a real `~/.rigcode/relay.json` do not leak into tests.
 */
const RELAY_FILE = (): string => {
  if (relayFileOverride) return relayFileOverride;
  if (process.env.VITEST && !process.env.RIG_DATA_DIR) {
    return join(dataDir(), "__vitest_absent_relay.json");
  }
  return join(dataDir(), "relay.json");
};

/** Test helper: point relay config load at a temp path (null restores default). */
export function setRelayFileForTests(path: string | null): void {
  relayFileOverride = path;
}

/** Parsed `~/.rigcode/relay.json` — external relay contract, not a Rig-hosted Connect. */
export type RelayConfigFile = {
  url: string;
  token?: string;
  label?: string;
};

export type RelayResolution = {
  endpoints: RelayEndpoint[];
  /** Wall-clock when discovery last succeeded with ≥1 endpoint. */
  updatedAt: number | null;
};

export type TailscaleRelayProbe = () => Promise<RelayEndpoint[]>;

export type RelayStatusOptions = {
  refresh?: boolean;
  /** Override config file path (tests). */
  configPath?: string;
  /** Override Tailscale Funnel/Serve probe (tests). */
  probeTailscaleRelay?: TailscaleRelayProbe;
  /** Full resolution override (tests). */
  resolveRelay?: () => Promise<RelayResolution>;
};

function unavailableRelayStatus(detail = RELAY_UNAVAILABLE_DETAIL): RelayStatus {
  return {
    availability: "unavailable",
    detail,
    endpoints: [],
    updatedAt: null,
  };
}

/** Soft-parse `relay.json`. Returns null when missing/invalid — never throws. */
export function loadRelayConfig(path = RELAY_FILE()): RelayConfigFile | null {
  try {
    if (!existsSync(path)) return null;
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    const url = typeof raw.url === "string" ? raw.url.trim() : "";
    if (!url || url.length > 2048) return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    } catch {
      return null;
    }
    const token =
      typeof raw.token === "string" && raw.token.trim()
        ? raw.token.trim().slice(0, 4096)
        : undefined;
    const label =
      typeof raw.label === "string" && raw.label.trim()
        ? raw.label.trim().slice(0, 200)
        : undefined;
    return { url, token, label };
  } catch {
    return null;
  }
}

/** Parse host + port from an http(s) URL for RemoteEnvironment fields. */
export function hostPortFromUrl(urlStr: string): { host: string; port: number } | null {
  try {
    const u = new URL(urlStr);
    if (!u.hostname) return null;
    const port =
      u.port && Number(u.port)
        ? Number(u.port)
        : u.protocol === "https:"
          ? 443
          : u.protocol === "http:"
            ? 80
            : NaN;
    if (!Number.isFinite(port) || port < 1 || port > 65_535) return null;
    return { host: u.hostname, port };
  } catch {
    return null;
  }
}

function configEndpoint(cfg: RelayConfigFile): RelayEndpoint {
  return {
    id: "relay-config",
    label: cfg.label?.trim() || "Configured relay",
    url: cfg.url.replace(/\/$/, ""),
    source: "config",
  };
}

const HTTPS_URL_RE = /https:\/\/[^\s"'<>\\]+/gi;

/** Pull distinct https:// URLs from Tailscale serve/funnel JSON or text. */
export function extractTailscaleRelayUrls(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(HTTPS_URL_RE)) {
    let raw = match[0]!.replace(/[.,;)\]]+$/, "");
    // Serve JSON keys look like "https://host.ts.net:443" — normalize port 443 away.
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:") continue;
      if (u.port === "443") {
        u.port = "";
        raw = u.toString().replace(/\/$/, "");
      } else {
        raw = u.toString().replace(/\/$/, "");
      }
    } catch {
      continue;
    }
    if (seen.has(raw)) continue;
    seen.add(raw);
    found.push(raw);
    if (found.length >= 8) break;
  }
  return found;
}

function looksLikeFunnelText(text: string): boolean {
  return /\bfunnel\b/i.test(text);
}

/**
 * Best-effort Tailscale Funnel / Serve public HTTPS URL(s).
 * Discovery only — does not enable Funnel or mutate Tailscale config. Never throws.
 * Under Vitest the real CLI is skipped (inject `probeTailscaleRelay` in tests).
 */
export async function probeTailscaleRelay(): Promise<RelayEndpoint[]> {
  if (process.env.VITEST) return [];
  const bin = findBinary(["tailscale"]);
  if (!bin) return [];

  const endpoints: RelayEndpoint[] = [];
  const seen = new Set<string>();

  const tryCmd = async (
    args: string[],
    source: RelayEndpointSource,
    label: string,
  ): Promise<void> => {
    const r = await runQuick(bin, args, 4_000);
    const blob = `${r.stdout}\n${r.stderr}`;
    if (!blob.trim()) return;
    // Prefer Funnel labeling when the command or output mentions Funnel.
    const useSource: RelayEndpointSource =
      source === "tailscale_serve" && looksLikeFunnelText(blob) ? "tailscale_funnel" : source;
    const useLabel =
      useSource === "tailscale_funnel" ? "Tailscale Funnel" : label;
    for (const url of extractTailscaleRelayUrls(blob)) {
      if (seen.has(url)) continue;
      seen.add(url);
      endpoints.push({
        id: `relay-ts-${endpoints.length + 1}`,
        label: useLabel,
        url,
        source: useSource,
      });
    }
  };

  // Funnel first (public Internet), then serve (may also report Funnel-on HTTPS).
  await tryCmd(["funnel", "status", "--json"], "tailscale_funnel", "Tailscale Funnel");
  if (endpoints.length === 0) {
    await tryCmd(["funnel", "status"], "tailscale_funnel", "Tailscale Funnel");
  }
  await tryCmd(["serve", "status", "--json"], "tailscale_serve", "Tailscale Serve");
  if (!endpoints.some((e) => e.source === "tailscale_serve" || e.source === "tailscale_funnel")) {
    await tryCmd(["serve", "status"], "tailscale_serve", "Tailscale Serve");
  }

  return endpoints;
}

/** Resolve configured + detected relay endpoints (soft-fail). */
export async function resolveRelayEndpoints(
  opts: {
    configPath?: string;
    probeTailscaleRelay?: TailscaleRelayProbe;
  } = {},
): Promise<RelayResolution> {
  const endpoints: RelayEndpoint[] = [];
  const cfg = loadRelayConfig(opts.configPath ?? RELAY_FILE());
  if (cfg) endpoints.push(configEndpoint(cfg));

  try {
    const probe = opts.probeTailscaleRelay ?? probeTailscaleRelay;
    const ts = await probe();
    for (const ep of ts) {
      if (endpoints.some((e) => e.url === ep.url)) continue;
      endpoints.push(ep);
    }
  } catch {
    // ignore Tailscale probe failures
  }

  return {
    endpoints,
    updatedAt: endpoints.length > 0 ? Date.now() : null,
  };
}

function relayStatusFromResolution(resolved: RelayResolution): RelayStatusResult {
  if (resolved.endpoints.length === 0) {
    return {
      status: unavailableRelayStatus(),
      implemented: false,
    };
  }
  const sources = [...new Set(resolved.endpoints.map((e) => e.source).filter(Boolean))];
  const parts: string[] = [];
  if (sources.includes("config")) parts.push("~/.rigcode/relay.json");
  if (sources.includes("tailscale_funnel") || sources.includes("tailscale_serve")) {
    parts.push("Tailscale Funnel/Serve");
  }
  const via = parts.length > 0 ? parts.join(" + ") : "discovered endpoint";
  return {
    status: {
      availability: "connected",
      detail: `Relay endpoint available via ${via}. Rig-hosted public Connect is still TODO.`,
      endpoints: resolved.endpoints,
      updatedAt: resolved.updatedAt,
    },
    implemented: true,
  };
}

function relayEnvironmentsFromEndpoints(endpoints: RelayEndpoint[]): RemoteEnvironment[] {
  const out: RemoteEnvironment[] = [];
  for (const ep of endpoints) {
    const hp = hostPortFromUrl(ep.url);
    if (!hp) continue;
    out.push({
      id: ep.id,
      label: ep.label,
      kind: "relay",
      host: hp.host,
      port: hp.port,
      url: ep.url,
      isCurrent: false,
      online: true,
    });
  }
  return out;
}

/**
 * Relay discovery status.
 * `implemented: true` only when `relay.json` and/or Tailscale Funnel/Serve yield a URL.
 * Does not claim a Rig-hosted Connect service.
 */
export async function relayStatus(opts: RelayStatusOptions = {}): Promise<RelayStatusResult> {
  void opts.refresh;
  try {
    const resolve =
      opts.resolveRelay ??
      (() =>
        resolveRelayEndpoints({
          configPath: opts.configPath,
          probeTailscaleRelay: opts.probeTailscaleRelay,
        }));
    return relayStatusFromResolution(await resolve());
  } catch {
    return {
      status: unavailableRelayStatus(),
      implemented: false,
    };
  }
}

/**
 * Refresh relay discovery — does not invent or register onto a hosted Connect URL.
 * When endpoints already exist, returns them (`implemented: true`). Otherwise unavailable
 * with setup guidance. Optional `label` is informational only (not persisted).
 */
export async function relayRegister(
  opts: RelayStatusOptions & { label?: string } = {},
): Promise<RelayRegisterResult> {
  void opts.label;
  return relayStatus(opts);
}

/** Stable fingerprint so orchestrator can broadcast only on meaningful host changes. */
export function hostStatusFingerprint(status: HostServiceStatus): string {
  return JSON.stringify({
    state: status.state,
    detail: status.detail,
    endpoints: status.endpoints,
  });
}

/** Stable fingerprint for environment list push dedupe. */
export function environmentsFingerprint(environments: RemoteEnvironment[]): string {
  return JSON.stringify(
    environments.map((e) => ({
      id: e.id,
      kind: e.kind,
      host: e.host,
      port: e.port,
      url: e.url ?? null,
      online: e.online ?? null,
      isCurrent: e.isCurrent ?? false,
    })),
  );
}
