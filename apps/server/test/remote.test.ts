import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lanEnvironmentId, subnetHostOrder } from "../src/lan-scan.js";
import {
  environmentsFingerprint,
  extractTailscaleRelayUrls,
  hostDaemon,
  hostDaemonGenerate,
  hostDaemonInstall,
  hostPortFromUrl,
  hostService,
  hostStatusFingerprint,
  type LanScanFn,
  listEnvironments,
  loadRelayConfig,
  relayRegister,
  relayStatus,
  setRelayFileForTests,
  type TailscaleProbe,
  type TailscaleRelayProbe,
} from "../src/remote.js";

const noTailscale: TailscaleProbe = async () => null;
const noLan: LanScanFn = async () => [];
const noRelayTs: TailscaleRelayProbe = async () => [];

afterEach(() => {
  setRelayFileForTests(null);
});

describe("host.service", () => {
  it("reports stopped when port is unset", () => {
    const r = hostService({ port: 0, bindHost: "127.0.0.1" });
    expect(r.implemented).toBe(true);
    expect(r.status.state).toBe("stopped");
    expect(r.status.endpoints).toEqual([]);
    expect(r.status.updatedAt).toBeNull();
  });

  it("reports running with localhost only on loopback bind", () => {
    const r = hostService({ port: 3000, bindHost: "127.0.0.1" });
    expect(r).toMatchObject({
      implemented: true,
      status: {
        state: "running",
        detail: expect.stringContaining("localhost:3000"),
        endpoints: [{ label: "Localhost", url: "http://127.0.0.1:3000" }],
      },
    });
    expect(r.status.updatedAt).toEqual(expect.any(Number));
  });

  it("includes LAN endpoints when bound beyond loopback", () => {
    const r = hostService(
      { port: 3000, bindHost: "0.0.0.0" },
      { lanHosts: () => ["192.168.1.10"] },
    );
    expect(r.status.state).toBe("running");
    expect(r.status.detail).toMatch(/LAN reachable/);
    expect(r.status.endpoints).toEqual([
      { label: "Localhost", url: "http://127.0.0.1:3000" },
      { label: "LAN", url: "http://192.168.1.10:3000" },
    ]);
  });

  it("still reports running if LAN enumeration fails", () => {
    const r = hostService(
      { port: 3000, bindHost: "0.0.0.0" },
      {
        lanHosts: () => {
          throw new Error("no ifaces");
        },
      },
    );
    expect(r.status.state).toBe("running");
    expect(r.status.endpoints).toEqual([{ label: "Localhost", url: "http://127.0.0.1:3000" }]);
  });
});

describe("environment.list", () => {
  it("returns only local when Tailscale and LAN yield nothing", async () => {
    const r = await listEnvironments(
      { port: 4242, bindHost: "127.0.0.1" },
      { probeTailscale: noTailscale, scanLan: noLan },
    );
    expect(r).toEqual({
      implemented: true,
      environments: [
        {
          id: "local",
          label: "This Mac",
          kind: "local",
          host: "127.0.0.1",
          port: 4242,
          isCurrent: true,
          online: true,
        },
      ],
    });
  });

  it("adds Tailscale when probe succeeds", async () => {
    const r = await listEnvironments(
      { port: 4242, bindHost: "0.0.0.0" },
      {
        probeTailscale: async () => ({ host: "100.64.1.2", online: true }),
        scanLan: noLan,
      },
    );
    expect(r.environments).toEqual([
      expect.objectContaining({ id: "local", host: "127.0.0.1", isCurrent: true }),
      {
        id: "tailscale",
        label: "Tailscale",
        kind: "tailscale",
        host: "100.64.1.2",
        port: 4242,
        isCurrent: false,
        online: true,
      },
    ]);
  });

  it("adds fixture LAN peers with kind lan and distinct ids", async () => {
    const scanLan: LanScanFn = async () => [
      { host: "192.168.1.40", port: 4580, name: "office-mac", online: true },
      { host: "192.168.1.55", port: 4580, name: null, online: false },
    ];
    const r = await listEnvironments(
      { port: 4242, bindHost: "127.0.0.1" },
      { probeTailscale: noTailscale, scanLan },
    );
    expect(r.environments.filter((e) => e.kind === "lan")).toEqual([
      {
        id: lanEnvironmentId("192.168.1.40", 4580),
        label: "office-mac",
        kind: "lan",
        host: "192.168.1.40",
        port: 4580,
        isCurrent: false,
        online: true,
      },
      {
        id: lanEnvironmentId("192.168.1.55", 4580),
        label: "LAN 192.168.1.55",
        kind: "lan",
        host: "192.168.1.55",
        port: 4580,
        isCurrent: false,
        online: false,
      },
    ]);
    expect(new Set(r.environments.map((e) => e.id)).size).toBe(r.environments.length);
  });

  it("omits LAN peers when scan fails without dropping local/Tailscale", async () => {
    const scanLan: LanScanFn = async () => {
      throw new Error("scan blew up");
    };
    const r = await listEnvironments(
      { port: 4242, bindHost: "127.0.0.1" },
      {
        probeTailscale: async () => ({ host: "100.64.9.9", online: true }),
        scanLan,
      },
    );
    expect(r.implemented).toBe(true);
    expect(r.environments.map((e) => e.kind)).toEqual(["local", "tailscale"]);
  });

  it("passes refresh budget hint into the LAN scan", async () => {
    const budgets: number[] = [];
    const scanLan: LanScanFn = async ({ budgetMs }) => {
      budgets.push(budgetMs);
      return [];
    };
    await listEnvironments(
      { port: 9, bindHost: "127.0.0.1" },
      { probeTailscale: noTailscale, scanLan, refresh: false },
    );
    await listEnvironments(
      { port: 9, bindHost: "127.0.0.1" },
      { probeTailscale: noTailscale, scanLan, refresh: true },
    );
    expect(budgets[0]).toBeLessThan(budgets[1]!);
    expect(budgets[0]).toBeLessThanOrEqual(1_000);
    expect(budgets[1]).toBeLessThanOrEqual(1_500);
  });

  it("omits Tailscale when offline/missing without failing", async () => {
    const r = await listEnvironments(
      { port: 9, bindHost: "127.0.0.1" },
      { probeTailscale: noTailscale, scanLan: noLan },
    );
    expect(r.implemented).toBe(true);
    expect(r.environments.every((e) => e.kind !== "tailscale")).toBe(true);
  });

  it("returns empty list when not listening", async () => {
    const r = await listEnvironments(
      { port: 0, bindHost: "127.0.0.1" },
      {
        probeTailscale: async () => ({ host: "100.1.1.1", online: true }),
        scanLan: async () => [{ host: "192.168.0.2", port: 4580, name: "x", online: true }],
      },
    );
    expect(r).toEqual({ implemented: true, environments: [] });
  });
});

describe("lan-scan helpers", () => {
  it("subnetHostOrder prioritizes nearby octets and skips self", () => {
    const hosts = subnetHostOrder("192.168.1.42");
    expect(hosts[0]).toBe("192.168.1.1");
    expect(hosts).not.toContain("192.168.1.42");
    expect(hosts).toHaveLength(253); // /24 minus self
  });

  it("probeDiscover fixture maps to lan environments via listEnvironments", async () => {
    const r = await listEnvironments(
      { port: 4580, bindHost: "127.0.0.1" },
      {
        probeTailscale: noTailscale,
        lanScanOptions: {
          persist: false,
          // Empty ifaces → no /24 sweep; only the injected known peer is probed.
          listLanHosts: () => [],
          knownPeers: [{ host: "10.0.0.9", port: 4580 }],
          probeDiscover: async (host, port) => {
            if (host === "10.0.0.9" && port === 4580) {
              return { app: "rigcode", name: "peer-mac", port: 4580 };
            }
            return null;
          },
        },
      },
    );
    const lan = r.environments.filter((e) => e.kind === "lan");
    expect(
      lan.some((e) => e.host === "10.0.0.9" && e.online === true && e.label === "peer-mac"),
    ).toBe(true);
  });
});

describe("relay config + Tailscale URL helpers", () => {
  it("loadRelayConfig accepts url + optional token/label", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-relay-"));
    const path = join(dir, "relay.json");
    writeFileSync(
      path,
      JSON.stringify({
        url: "https://relay.example.com/rig",
        token: "secret-token",
        label: "Office tunnel",
      }),
    );
    expect(loadRelayConfig(path)).toEqual({
      url: "https://relay.example.com/rig",
      token: "secret-token",
      label: "Office tunnel",
    });
  });

  it("loadRelayConfig rejects missing, invalid, or non-http URLs", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-relay-"));
    expect(loadRelayConfig(join(dir, "nope.json"))).toBeNull();
    writeFileSync(join(dir, "bad.json"), "{not json");
    expect(loadRelayConfig(join(dir, "bad.json"))).toBeNull();
    writeFileSync(join(dir, "ftp.json"), JSON.stringify({ url: "ftp://x" }));
    expect(loadRelayConfig(join(dir, "ftp.json"))).toBeNull();
    writeFileSync(join(dir, "empty.json"), JSON.stringify({ token: "x" }));
    expect(loadRelayConfig(join(dir, "empty.json"))).toBeNull();
  });

  it("hostPortFromUrl maps https default port 443", () => {
    expect(hostPortFromUrl("https://fun.tail123.ts.net/path")).toEqual({
      host: "fun.tail123.ts.net",
      port: 443,
    });
    expect(hostPortFromUrl("http://127.0.0.1:9999")).toEqual({ host: "127.0.0.1", port: 9999 });
  });

  it("extractTailscaleRelayUrls normalizes serve JSON keys", () => {
    const urls = extractTailscaleRelayUrls(
      JSON.stringify({
        Web: {
          "https://desk.tailnet.ts.net:443": {
            Handlers: { "/": { Proxy: "http://127.0.0.1:4580" } },
          },
        },
      }),
    );
    expect(urls).toEqual(["https://desk.tailnet.ts.net"]);
  });
});

describe("relay.status / relay.register", () => {
  it("reports unavailable without faking a hosted Connect service", async () => {
    const status = await relayStatus({
      configPath: join(tmpdir(), "rig-absent-relay.json"),
      probeTailscaleRelay: noRelayTs,
    });
    expect(status.implemented).toBe(false);
    expect(status.status).toEqual({
      availability: "unavailable",
      detail: expect.stringMatching(/relay\.json|Funnel|Connect/i),
      endpoints: [],
      updatedAt: null,
    });
    expect(status.status.detail).not.toMatch(/working public relay/i);

    const registered = await relayRegister({
      label: "phone",
      configPath: join(tmpdir(), "rig-absent-relay.json"),
      probeTailscaleRelay: noRelayTs,
    });
    expect(registered.implemented).toBe(false);
    expect(registered.status.availability).toBe("unavailable");
    expect(registered.status.endpoints).toEqual([]);
  });

  it("honors ~/.rigcode/relay.json with implemented true", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-relay-"));
    const path = join(dir, "relay.json");
    writeFileSync(
      path,
      JSON.stringify({ url: "https://bridge.example.org", token: "t", label: "Bridge" }),
    );
    const status = await relayStatus({
      configPath: path,
      probeTailscaleRelay: noRelayTs,
    });
    expect(status.implemented).toBe(true);
    expect(status.status.availability).toBe("connected");
    expect(status.status.endpoints).toEqual([
      {
        id: "relay-config",
        label: "Bridge",
        url: "https://bridge.example.org",
        source: "config",
      },
    ]);
    expect(status.status.detail).toMatch(/relay\.json/i);
    expect(status.status.detail).toMatch(/Connect is still TODO/i);
    expect(status.status.updatedAt).toEqual(expect.any(Number));
  });

  it("detects Tailscale Funnel/Serve URLs as relay endpoints", async () => {
    const status = await relayStatus({
      configPath: join(tmpdir(), "rig-absent-relay.json"),
      probeTailscaleRelay: async () => [
        {
          id: "relay-ts-1",
          label: "Tailscale Funnel",
          url: "https://mac.tail123.ts.net",
          source: "tailscale_funnel",
        },
      ],
    });
    expect(status.implemented).toBe(true);
    expect(status.status.availability).toBe("connected");
    expect(status.status.endpoints[0]).toMatchObject({
      source: "tailscale_funnel",
      url: "https://mac.tail123.ts.net",
    });
  });

  it("relay.register refreshes discovery and does not invent a URL", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-relay-"));
    const path = join(dir, "relay.json");
    writeFileSync(path, JSON.stringify({ url: "https://cfg.example" }));
    const registered = await relayRegister({
      label: "ignored-for-now",
      configPath: path,
      probeTailscaleRelay: noRelayTs,
    });
    expect(registered.implemented).toBe(true);
    expect(registered.status.endpoints).toHaveLength(1);
    expect(registered.status.endpoints[0]?.url).toBe("https://cfg.example");
  });

  it("environment.list includes kind relay when configured", async () => {
    const r = await listEnvironments(
      { port: 4242, bindHost: "127.0.0.1" },
      {
        probeTailscale: noTailscale,
        scanLan: noLan,
        resolveRelay: async () => ({
          endpoints: [
            {
              id: "relay-config",
              label: "Bridge",
              url: "https://bridge.example.org",
              source: "config",
            },
          ],
          updatedAt: 1,
        }),
      },
    );
    expect(r.environments.filter((e) => e.kind === "relay")).toEqual([
      {
        id: "relay-config",
        label: "Bridge",
        kind: "relay",
        host: "bridge.example.org",
        port: 443,
        url: "https://bridge.example.org",
        isCurrent: false,
        online: true,
      },
    ]);
  });
});

describe("host.daemon", () => {
  it("macOS: not_installed when LaunchAgent plist is missing (mocked fs)", async () => {
    const r = await hostDaemon({
      platform: "darwin",
      fs: {
        exists: () => false,
        mkdir: () => {},
        writeFile: () => {},
        homedir: () => "/Users/test",
      },
      exec: async () => ({ ok: false, stdout: "", stderr: "not found", timedOut: false }),
      now: () => 1_700_000_000_000,
    });
    expect(r.implemented).toBe(true);
    expect(r.status.state).toBe("not_installed");
    expect(r.status.unit).toBe("com.rigcode.host");
    expect(r.status.path).toBe("/Users/test/Library/LaunchAgents/com.rigcode.host.plist");
    expect(r.status.loaded).toBe(false);
    expect(r.status.detail).toMatch(/host\.daemon\.install|launchctl load/i);
    expect(r.status.updatedAt).toBe(1_700_000_000_000);
  });

  it("macOS: stopped when plist exists but launchctl reports not loaded", async () => {
    const r = await hostDaemon({
      platform: "darwin",
      fs: {
        exists: (p) => p.endsWith("com.rigcode.host.plist"),
        mkdir: () => {},
        writeFile: () => {},
        homedir: () => "/Users/test",
      },
      exec: async () => ({
        ok: false,
        stdout: "",
        stderr: "Could not find service com.rigcode.host",
        timedOut: false,
      }),
      uid: 501,
    });
    expect(r.implemented).toBe(true);
    expect(r.status.state).toBe("stopped");
    expect(r.status.loaded).toBe(false);
    expect(r.status.detail).toMatch(/not loaded/i);
  });

  it("macOS: running when launchctl print shows running state", async () => {
    const r = await hostDaemon({
      platform: "darwin",
      fs: {
        exists: () => true,
        mkdir: () => {},
        writeFile: () => {},
        homedir: () => "/Users/test",
      },
      exec: async (cmd, args) => {
        expect(cmd).toBe("launchctl");
        expect(args[0]).toBe("print");
        expect(args[1]).toBe("gui/501/com.rigcode.host");
        return {
          ok: true,
          stdout: "state = running\npid = 12345\n",
          stderr: "",
          timedOut: false,
        };
      },
      uid: 501,
    });
    expect(r).toMatchObject({
      implemented: true,
      status: { state: "running", loaded: true, unit: "com.rigcode.host" },
    });
  });

  it("linux soft-fails with systemd TODO; windows with Service TODO", async () => {
    const linux = await hostDaemon({ platform: "linux" });
    expect(linux.implemented).toBe(true);
    expect(linux.status.state).toBe("unavailable");
    expect(linux.status.detail).toMatch(/systemd/i);
    expect(linux.status.detail).toMatch(/TODO/i);

    const win = await hostDaemon({ platform: "win32" });
    expect(win.implemented).toBe(true);
    expect(win.status.state).toBe("unavailable");
    expect(win.status.detail).toMatch(/Windows Service/i);
  });
});

describe("host.daemon.generate", () => {
  it("returns LaunchAgent plist preview on darwin without writing", async () => {
    let wrote = false;
    const r = await hostDaemonGenerate({
      platform: "darwin",
      programArguments: ["/usr/bin/node", "/opt/rig/server/index.mjs"],
      workingDirectory: "/opt/rig",
      fs: {
        exists: () => false,
        mkdir: () => {
          wrote = true;
        },
        writeFile: () => {
          wrote = true;
        },
        homedir: () => "/Users/test",
      },
    });
    expect(wrote).toBe(false);
    expect(r.implemented).toBe(true);
    expect(r.kind).toBe("launchd");
    expect(r.unit).toBe("com.rigcode.host");
    expect(r.path).toBe("/Users/test/Library/LaunchAgents/com.rigcode.host.plist");
    expect(r.content).toContain("<key>Label</key>");
    expect(r.content).toContain("com.rigcode.host");
    expect(r.content).toContain("/usr/bin/node");
    expect(r.content).toContain("/opt/rig/server/index.mjs");
    expect(r.detail).toMatch(/Preview only/i);
  });

  it("returns systemd unit preview on linux", async () => {
    const r = await hostDaemonGenerate({
      platform: "linux",
      programArguments: ["/usr/bin/node", "/opt/rig/server/index.mjs"],
      workingDirectory: "/opt/rig",
      fs: {
        exists: () => false,
        mkdir: () => {},
        writeFile: () => {},
        homedir: () => "/home/test",
      },
    });
    expect(r.kind).toBe("systemd");
    expect(r.unit).toBe("rigcode-host.service");
    expect(r.content).toMatch(/\[Service\]/);
    expect(r.content).toContain("ExecStart=");
    expect(r.detail).toMatch(/TODO/i);
  });
});

describe("host.daemon.install", () => {
  it("refuses without confirm: true and does not write", async () => {
    let wrote = false;
    const r = await hostDaemonInstall(
      { confirm: false },
      {
        platform: "darwin",
        fs: {
          exists: () => false,
          mkdir: () => {},
          writeFile: () => {
            wrote = true;
          },
          homedir: () => "/Users/test",
        },
        exec: async () => {
          throw new Error("launchctl must not run");
        },
      },
    );
    expect(wrote).toBe(false);
    expect(r.written).toBe(false);
    expect(r.loaded).toBe(false);
    expect(r.detail).toMatch(/confirm:\s*true/i);
  });

  it("writes plist and calls launchctl load only when confirm: true (mocked)", async () => {
    const files = new Map<string, string>();
    const launchctlCalls: string[][] = [];
    const home = "/Users/test";
    const plist = `${home}/Library/LaunchAgents/com.rigcode.host.plist`;

    const r = await hostDaemonInstall(
      { confirm: true },
      {
        platform: "darwin",
        programArguments: ["/usr/bin/node", "/opt/rig/server.js"],
        workingDirectory: "/opt/rig",
        fs: {
          exists: (p) => files.has(p),
          mkdir: () => {},
          writeFile: (p, data) => {
            files.set(p, data);
          },
          homedir: () => home,
        },
        exec: async (cmd, args) => {
          expect(cmd).toBe("launchctl");
          launchctlCalls.push(args);
          if (args[0] === "load") {
            return { ok: true, stdout: "", stderr: "", timedOut: false };
          }
          // post-install status probe
          return {
            ok: true,
            stdout: "state = running\npid = 99\n",
            stderr: "",
            timedOut: false,
          };
        },
        uid: 501,
      },
    );

    expect(r.written).toBe(true);
    expect(r.loaded).toBe(true);
    expect(r.path).toBe(plist);
    expect(files.get(plist)).toContain("com.rigcode.host");
    expect(launchctlCalls.some((a) => a[0] === "load" && a.includes(plist))).toBe(true);
    expect(r.status.state).toBe("running");
  });

  it("confirm + load:false writes plist but skips launchctl load", async () => {
    const files = new Map<string, string>();
    const r = await hostDaemonInstall(
      { confirm: true, load: false },
      {
        platform: "darwin",
        programArguments: ["/bin/echo", "rig"],
        fs: {
          exists: (p) => files.has(p),
          mkdir: () => {},
          writeFile: (p, data) => {
            files.set(p, data);
          },
          homedir: () => "/Users/test",
        },
        // Status probe only — must never see `load`.
        exec: async (_cmd, args) => {
          expect(args[0]).not.toBe("load");
          return {
            ok: false,
            stdout: "",
            stderr: "Could not find service",
            timedOut: false,
          };
        },
      },
    );
    expect(r.written).toBe(true);
    expect(r.loaded).toBe(false);
    expect(r.detail).toMatch(/load skipped/i);
    expect(files.size).toBe(1);
    expect(r.status.state).toBe("stopped");
  });
});

describe("fingerprints", () => {
  it("hostStatusFingerprint ignores updatedAt noise", () => {
    const a = hostService({ port: 1, bindHost: "127.0.0.1" }).status;
    const b = { ...a, updatedAt: (a.updatedAt ?? 0) + 99 };
    expect(hostStatusFingerprint(a)).toBe(hostStatusFingerprint(b));
  });

  it("environmentsFingerprint changes when Tailscale or LAN peers appear", async () => {
    const localOnly = await listEnvironments(
      { port: 9, bindHost: "127.0.0.1" },
      { probeTailscale: noTailscale, scanLan: noLan },
    );
    const withTs = await listEnvironments(
      { port: 9, bindHost: "127.0.0.1" },
      {
        probeTailscale: async () => ({ host: "100.64.0.1", online: true }),
        scanLan: noLan,
      },
    );
    const withLan = await listEnvironments(
      { port: 9, bindHost: "127.0.0.1" },
      {
        probeTailscale: noTailscale,
        scanLan: async () => [{ host: "192.168.1.2", port: 4580, name: "other", online: true }],
      },
    );
    expect(environmentsFingerprint(localOnly.environments)).not.toBe(
      environmentsFingerprint(withTs.environments),
    );
    expect(environmentsFingerprint(localOnly.environments)).not.toBe(
      environmentsFingerprint(withLan.environments),
    );
  });
});
