import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { dataDir } from "./config.js";

export type PairingFile = {
  /** When true, the server listens on the LAN and accepts token-authenticated clients. */
  enabled: boolean;
  /** Shared secret phones must present on `/ws?token=…`. */
  token: string;
};

export type PairingStatus = {
  enabled: boolean;
  /** Present for local (loopback) callers only. */
  token?: string;
  port: number;
  /** Reachable LAN IPv4 addresses for this machine. */
  hosts: string[];
  /** Deep link / QR payload the mobile app scans. */
  pairUrl?: string;
  bind: "loopback" | "lan";
};

const pairingPath = () => join(dataDir(), "pairing.json");

function newToken() {
  // Short enough to type, long enough to be impractical to guess on a LAN.
  return randomBytes(9).toString("base64url");
}

export function loadPairing(): PairingFile {
  try {
    const raw = JSON.parse(readFileSync(pairingPath(), "utf8")) as Partial<PairingFile>;
    if (
      typeof raw.enabled === "boolean" &&
      typeof raw.token === "string" &&
      raw.token.length >= 8
    ) {
      return { enabled: raw.enabled, token: raw.token };
    }
  } catch {}
  return { enabled: false, token: newToken() };
}

export function savePairing(next: PairingFile) {
  writeFileSync(pairingPath(), `${JSON.stringify(next, null, 2)}\n`);
}

/** IPv4 addresses on non-internal interfaces (Wi‑Fi / Ethernet). */
export function lanHosts(): string[] {
  const out: string[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!list) continue;
    // VPN, Docker and VM adapters aren't reachable from a phone; the QR would point at them.
    if (/^(utun|awdl|llw|bridge|docker|veth|vmnet|vboxnet|tun|tap|lo)/.test(name)) continue;
    for (const info of list) {
      if (info.internal || info.family !== "IPv4") continue;
      out.push(info.address);
    }
  }
  return out;
}

export function pairUrl(host: string, port: number, token: string, name?: string) {
  // `host` may list several addresses (comma separated); the phone tries each.
  const q = new URLSearchParams({ host, port: String(port), token });
  if (name) q.set("name", name);
  return `rigcode://pair?${q}`;
}

export function pairingStatus(port: number, includeSecret: boolean): PairingStatus {
  const file = loadPairing();
  const hosts = lanHosts();
  const bind = file.enabled ? "lan" : "loopback";
  const primary = hosts[0];
  return {
    enabled: file.enabled,
    token: includeSecret ? file.token : undefined,
    port,
    hosts,
    pairUrl:
      includeSecret && file.enabled && primary
        ? pairUrl(hosts.join(","), port, file.token, hostname().replace(/\.local$/, ""))
        : undefined,
    bind,
  };
}

/** Ensure a pairing.json exists so restarts keep a stable token. */
export function ensurePairingFile() {
  if (existsSync(pairingPath())) return loadPairing();
  const fresh = loadPairing();
  savePairing(fresh);
  return fresh;
}

export function setPairingEnabled(enabled: boolean): PairingFile {
  const cur = loadPairing();
  const next = { ...cur, enabled };
  savePairing(next);
  return next;
}

export function rotatePairingToken(): PairingFile {
  const cur = loadPairing();
  const next = { ...cur, token: newToken() };
  savePairing(next);
  return next;
}

/** Bind address for the HTTP/WS server based on pairing. */
export function listenHost(): string {
  return loadPairing().enabled ? "0.0.0.0" : "127.0.0.1";
}
