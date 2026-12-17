import { describe, expect, it } from "vitest";
import { appBundle, groupApps, isProtected, parsePs, suggest } from "../src/activity.js";
import { catalog, isCatalogModel, ollamaBase } from "../src/local-models.js";

const GB = 1024 ** 3;
const ps = [
  "  1     0     0   0.2  15552 /sbin/launchd",
  "  500   1   501  12.0 2000000 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "  501 500   501  40.0 1000000 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)",
  "  600   1   501   0.0  20000 /System/Library/CoreServices/Dock.app/Contents/MacOS/Dock",
  "  700   1     0   0.0  20000 /usr/local/bin/root-thing",
  "  800   1   501  95.0 300000 /usr/local/bin/node",
  "  900   1   501   1.0 200000 /Applications/Rig.app/Contents/MacOS/Rig",
  "  901 900   501   1.0 100000 /Users/me/.rigcode/node",
].join("\n");

describe("activity", () => {
  const procs = parsePs(ps);

  it("parses ps output with spaces in paths", () => {
    expect(procs).toHaveLength(8);
    expect(procs[2]?.path).toContain("Helper (Renderer)");
    expect(procs[1]?.rss).toBe(2000000 * 1024);
  });

  it("finds the outermost app bundle", () => {
    expect(appBundle(procs[2]?.path ?? "")).toBe("/Applications/Google Chrome.app");
    expect(appBundle("/usr/local/bin/node")).toBeNull();
  });

  it("groups helpers under their app and quits only the root", () => {
    const apps = groupApps(procs, 501, 901);
    const chrome = apps.find((a) => a.name === "Google Chrome");
    expect(chrome?.processes).toBe(2);
    expect(chrome?.pids).toEqual([500]);
    expect(chrome?.memoryBytes).toBe(3000000 * 1024);
    expect(chrome?.protected).toBe(false);
  });

  it("protects system processes, other users and Rig itself", () => {
    const apps = groupApps(procs, 501, 901);
    const byName = (n: string) => apps.find((a) => a.name === n);
    expect(byName("launchd")?.protected).toBe(true);
    expect(byName("Dock")?.protected).toBe(true);
    expect(byName("root-thing")?.protected).toBe(true);
    expect(byName("Rig")?.protected).toBe(true);
    // The Rig server's own process (pid 901) and its parent.
    expect(byName("node")?.pids).toEqual([800]);
    const rigServer = procs.find((p) => p.pid === 901);
    expect(rigServer && isProtected(rigServer, 501, new Set([901, 900]))).toBe(true);
  });

  it("suggests quitting big apps when memory is tight and unloading local models", () => {
    const apps = groupApps(procs, 501, 901);
    const base = {
      at: 0,
      platform: "darwin",
      cpu: { percent: 50, cores: 8, model: "", load: [1] },
      memory: {
        totalBytes: 16 * GB,
        usedBytes: 15 * GB,
        swapUsedBytes: 3 * GB,
        swapTotalBytes: 4 * GB,
      },
      disk: { freeBytes: 100 * GB, totalBytes: 500 * GB },
      apps,
    };
    const hot = new Map<string, number>();
    const s = suggest(base, [{ id: "qwen3:8b", bytes: 6 * GB }], hot);
    expect(s.map((x) => x.id)).toContain("unload:qwen3:8b");
    const quit = s.find((x) => x.id.startsWith("mem:"));
    expect(quit?.action).toMatchObject({ kind: "quit", pids: [500] });
    expect(s.some((x) => x.action?.kind === "quit" && x.action.name === "Dock")).toBe(false);
  });

  it("flags a CPU hog only after it stays busy", () => {
    const apps = groupApps(procs, 501, 901);
    const base = {
      at: 0,
      platform: "darwin",
      cpu: { percent: 50, cores: 8, model: "", load: [1] },
      memory: { totalBytes: 16 * GB, usedBytes: 4 * GB, swapUsedBytes: 0, swapTotalBytes: 0 },
      disk: { freeBytes: 100 * GB, totalBytes: 500 * GB },
      apps,
    };
    const hot = new Map<string, number>();
    expect(suggest(base, [], hot).some((x) => x.id.startsWith("cpu:"))).toBe(false);
    const second = suggest(base, [], hot).filter((x) => x.id.startsWith("cpu:"));
    expect(second.map((x) => x.title)).toEqual(["node is busy (95% CPU)"]);
  });
});

describe("local models", () => {
  it("recommends the best model that fits in memory", () => {
    expect(catalog(16 * GB).find((m) => m.recommended)?.id).toBe("qwen3:8b");
    expect(catalog(8 * GB).find((m) => m.recommended)?.id).toBe("qwen3:4b");
    expect(catalog(64 * GB).find((m) => m.recommended)?.id).toBe("qwen3-coder:30b");
  });

  it("only installs listed models", () => {
    expect(isCatalogModel("qwen3:8b")).toBe(true);
    expect(isCatalogModel("someone/random-model")).toBe(false);
  });

  it("reads OLLAMA_HOST", () => {
    expect(ollamaBase({})).toBe("http://127.0.0.1:11434");
    expect(ollamaBase({ OLLAMA_HOST: "0.0.0.0:11500" })).toBe("http://127.0.0.1:11500");
    expect(ollamaBase({ OLLAMA_HOST: "http://box.local" })).toBe("http://box.local:11434");
  });
});
