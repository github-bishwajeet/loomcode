import { z } from "zod";

// ---------- Wave 3 remote / multi-environment ----------

export const HostServiceState = z.enum([
  "stopped",
  "starting",
  "running",
  "degraded",
  "error",
  "unknown",
]);
export type HostServiceState = z.infer<typeof HostServiceState>;

/** Status of the Rig host (this HTTP/WS process for now; dedicated daemon later). */
export const HostServiceStatus = z.object({
  state: HostServiceState,
  detail: z.string().nullable(),
  /** When `state` last changed; null when never observed. */
  updatedAt: z.number().nullable(),
  /** Reachable bases (localhost, LAN, Tailscale; relay later). */
  endpoints: z
    .array(
      z.object({
        label: z.string(),
        url: z.string(),
      }),
    )
    .default([]),
});
export type HostServiceStatus = z.infer<typeof HostServiceStatus>;

export const RemoteEnvironmentKind = z.enum(["local", "lan", "tailscale", "relay"]);
export type RemoteEnvironmentKind = z.infer<typeof RemoteEnvironmentKind>;

/** A Rig-capable environment the client may target (this Mac, another host, relay, …). */
export const RemoteEnvironment = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(200),
  kind: RemoteEnvironmentKind,
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65_535),
  /**
   * Full base URL when `kind` is `relay` (e.g. HTTPS Tailscale Funnel or configured
   * `~/.rigcode/relay.json`). Prefer this over host:port for scheme/path-preserving connects.
   */
  url: z.string().min(1).max(2048).optional(),
  /** True for the environment served by the connected WebSocket. */
  isCurrent: z.boolean().optional(),
  /** null = not probed yet */
  online: z.boolean().nullable().optional(),
});
export type RemoteEnvironment = z.infer<typeof RemoteEnvironment>;

/** Ack for `host.service` — local process status (distinct from LaunchAgent `host.daemon`). */
export const HostServiceResult = z.object({
  status: HostServiceStatus,
  /** True when this payload reports real host status (not a stub). */
  implemented: z.boolean(),
});
export type HostServiceResult = z.infer<typeof HostServiceResult>;

/** Ack for `environment.list` — local + optional Tailscale + LAN + configured/detected relay. */
export const EnvironmentListResult = z.object({
  environments: z.array(RemoteEnvironment),
  /** True when this payload reports real environments (not a stub). */
  implemented: z.boolean(),
});
export type EnvironmentListResult = z.infer<typeof EnvironmentListResult>;

// ---------- Connect-style relay (config + Tailscale Funnel/Serve; no hosted Connect yet) ----------

/** How a relay endpoint was discovered — never claims a Rig-hosted public Connect service. */
export const RelayEndpointSource = z.enum(["config", "tailscale_funnel", "tailscale_serve"]);
export type RelayEndpointSource = z.infer<typeof RelayEndpointSource>;

/** One published reachability endpoint via config or Tailscale Funnel/Serve. */
export const RelayEndpoint = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(200),
  /** Public or tunnel URL clients use to reach this host via relay. */
  url: z.string().min(1).max(2048),
  region: z.string().max(64).nullable().optional(),
  /** Origin of this endpoint (user config vs Tailscale CLI detection). */
  source: RelayEndpointSource.optional(),
});
export type RelayEndpoint = z.infer<typeof RelayEndpoint>;

export const RelayAvailability = z.enum([
  "unavailable",
  "registering",
  "connected",
  "error",
]);
export type RelayAvailability = z.infer<typeof RelayAvailability>;

/** Live relay registry state for this host. */
export const RelayStatus = z.object({
  availability: RelayAvailability,
  detail: z.string().nullable(),
  endpoints: z.array(RelayEndpoint).default([]),
  updatedAt: z.number().nullable(),
});
export type RelayStatus = z.infer<typeof RelayStatus>;

/**
 * Ack for `relay.status`.
 * `implemented: true` when `~/.rigcode/relay.json` and/or Tailscale Funnel/Serve expose a URL.
 * Hosted Rig Connect remains TODO — absence stays `implemented: false` with clear detail.
 */
export const RelayStatusResult = z.object({
  status: RelayStatus,
  /** True when at least one configured or detected relay endpoint exists. */
  implemented: z.boolean(),
});
export type RelayStatusResult = z.infer<typeof RelayStatusResult>;

/**
 * Ack for `relay.register`.
 * Does not invent a public Connect URL — refreshes discovery (config / Tailscale) only.
 */
export const RelayRegisterResult = z.object({
  status: RelayStatus,
  implemented: z.boolean(),
});
export type RelayRegisterResult = z.infer<typeof RelayRegisterResult>;

// ---------- Always-on host daemon (macOS LaunchAgent; Linux/Windows soft-fail) ----------

export const HostDaemonState = z.enum([
  "not_installed",
  "stopped",
  "running",
  "error",
  "unavailable",
]);
export type HostDaemonState = z.infer<typeof HostDaemonState>;

/** Separate always-on Rig daemon (launchd/systemd). Distinct from the current HTTP process. */
export const HostDaemonStatus = z.object({
  state: HostDaemonState,
  detail: z.string().nullable(),
  /** Unit name / launchd label (e.g. `com.rigcode.host`). */
  unit: z.string().max(200).nullable().optional(),
  /** Absolute path to the LaunchAgent plist when known (macOS). */
  path: z.string().max(1024).nullable().optional(),
  /** True when launchctl reports the job as loaded (macOS only). */
  loaded: z.boolean().nullable().optional(),
  updatedAt: z.number().nullable().optional(),
});
export type HostDaemonStatus = z.infer<typeof HostDaemonStatus>;

/**
 * Ack for `host.daemon`.
 * `implemented: true` — status probing + generate/install (macOS LaunchAgent) are live.
 * Linux systemd / Windows Service install remain TODO (soft-fail with honest detail).
 */
export const HostDaemonResult = z.object({
  status: HostDaemonStatus,
  implemented: z.boolean(),
});
export type HostDaemonResult = z.infer<typeof HostDaemonResult>;

/** Kind of unit preview returned by `host.daemon.generate`. */
export const HostDaemonUnitKind = z.enum(["launchd", "systemd", "windows_service", "none"]);
export type HostDaemonUnitKind = z.infer<typeof HostDaemonUnitKind>;

/** Ack for `host.daemon.generate` — returns a plist/unit text preview; never writes or loads. */
export const HostDaemonGenerateResult = z.object({
  kind: HostDaemonUnitKind,
  /** Suggested on-disk path (LaunchAgents plist or systemd unit). */
  path: z.string().max(1024).nullable(),
  /** launchd label / systemd unit name. */
  unit: z.string().max(200).nullable(),
  /** Full plist XML or unit file text; null when unavailable on this platform. */
  content: z.string().max(100_000).nullable(),
  detail: z.string().nullable(),
  implemented: z.boolean(),
});
export type HostDaemonGenerateResult = z.infer<typeof HostDaemonGenerateResult>;

/**
 * Ack for `host.daemon.install`.
 * Writes a user LaunchAgent and optionally `launchctl load` — only when `confirm: true`.
 * Never force-installs; Linux/Windows soft-fail.
 */
export const HostDaemonInstallResult = z.object({
  status: HostDaemonStatus,
  /** True when the plist/unit file was written. */
  written: z.boolean(),
  /** True when launchctl load (or equivalent) was attempted and succeeded. */
  loaded: z.boolean(),
  path: z.string().max(1024).nullable(),
  detail: z.string().nullable(),
  implemented: z.boolean(),
});
export type HostDaemonInstallResult = z.infer<typeof HostDaemonInstallResult>;

// ---------- Mobile push device registry (local only — no APNs/FCM) ----------

export const PushPlatform = z.enum(["ios", "android", "web", "unknown"]);
export type PushPlatform = z.infer<typeof PushPlatform>;

/** A phone/tablet (or web) device registered for future push notifications. */
export const PushDevice = z.object({
  id: z.string().min(1).max(128),
  platform: PushPlatform,
  /** Opaque client push token — stored locally; never forwarded to Apple/Google yet. */
  token: z.string().min(1).max(4096),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type PushDevice = z.infer<typeof PushDevice>;

/** Ack for `push.status` — local device registry is real; APNs/FCM delivery is not. */
export const PushStatusResult = z.object({
  devices: z.array(PushDevice),
  /**
   * True when local register/list/unregister works.
   * Delivery to Apple/Google remains unimplemented (`delivery: "local_registry"`).
   */
  implemented: z.boolean(),
  delivery: z.enum(["local_registry", "unavailable"]).default("local_registry"),
  detail: z.string().nullable().optional(),
});
export type PushStatusResult = z.infer<typeof PushStatusResult>;

/** Ack for `push.register` — upserts by token; never calls APNs/FCM. */
export const PushRegisterResult = z.object({
  device: PushDevice,
  /** True when a new device row was created; false when an existing token was updated. */
  created: z.boolean(),
  implemented: z.literal(true),
});
export type PushRegisterResult = z.infer<typeof PushRegisterResult>;

/** Ack for `push.unregister`. */
export const PushUnregisterResult = z.object({
  deviceId: z.string().min(1).max(128),
  deleted: z.boolean(),
  implemented: z.literal(true),
});
export type PushUnregisterResult = z.infer<typeof PushUnregisterResult>;

/** One would-send target from `push.test` (local simulation only). */
export const PushWouldSend = z.object({
  deviceId: z.string().min(1).max(128),
  platform: PushPlatform,
  title: z.string().max(200),
  body: z.string().max(2000),
});
export type PushWouldSend = z.infer<typeof PushWouldSend>;

/** Ack for `push.test` — describes what would be sent; never transmits. */
export const PushTestResult = z.object({
  wouldSend: z.array(PushWouldSend),
  /** Always false until APNs/FCM is wired. */
  sent: z.literal(false),
  /** True when the local would-send simulation ran (registry is real). */
  implemented: z.boolean(),
  detail: z.string().nullable().optional(),
});
export type PushTestResult = z.infer<typeof PushTestResult>;
