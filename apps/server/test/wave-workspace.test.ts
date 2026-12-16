import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_WORKFLOWS,
  browserPreview,
  detectDictationCapability,
  dictationStatus,
  listBrowserPreviewSessions,
  listDevices,
  listWorkflows,
  parseAdbDevicesL,
  parseSimctlDevicesJson,
  resetBrowserPreviewForTests,
  resolvePreviewUrl,
  setBrowserPreviewOpenerForTests,
  setDeviceExecForTests,
  setDevicePlatformForTests,
  setDictationCapabilityForTests,
  setWorkflowsFileForTests,
  threadPopOut,
} from "../src/wave-workspace.js";
import { Store } from "../src/store.js";

afterEach(() => {
  resetBrowserPreviewForTests();
  setBrowserPreviewOpenerForTests(null);
  setDeviceExecForTests(null);
  setDevicePlatformForTests(null);
  setWorkflowsFileForTests(null);
  setDictationCapabilityForTests(null);
});

describe("resolvePreviewUrl", () => {
  it("defaults to 127.0.0.1:3000", () => {
    expect(resolvePreviewUrl()).toBe("http://127.0.0.1:3000/");
    expect(resolvePreviewUrl(undefined, null)).toBe("http://127.0.0.1:3000/");
  });

  it("prefers explicit url, then last known", () => {
    expect(resolvePreviewUrl("http://localhost:5173/app")).toBe("http://localhost:5173/app");
    expect(resolvePreviewUrl(undefined, "https://example.com/")).toBe("https://example.com/");
    expect(resolvePreviewUrl("  https://a.test/x  ", "https://ignored/")).toBe("https://a.test/x");
  });

  it("rejects non-http schemes and falls back", () => {
    expect(resolvePreviewUrl("file:///tmp/x", "http://ok.test/")).toBe("http://ok.test/");
    expect(resolvePreviewUrl("javascript:alert(1)")).toBe("http://127.0.0.1:3000/");
    expect(resolvePreviewUrl("not a url", "https://last.test/")).toBe("https://last.test/");
  });
});

describe("browserPreview", () => {
  it("tracks a session with default url and opened:true when opener succeeds", async () => {
    const open = vi.fn(async () => true);
    setBrowserPreviewOpenerForTests(open);

    const r = await browserPreview();
    expect(r.implemented).toBe(true);
    expect(r.opened).toBe(true);
    expect(r.url).toBe("http://127.0.0.1:3000/");
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0]).toMatchObject({
      url: "http://127.0.0.1:3000/",
      threadId: null,
      active: true,
    });
    expect(open).toHaveBeenCalledWith("http://127.0.0.1:3000/");
  });

  it("accepts url + threadId and upserts the same url", async () => {
    setBrowserPreviewOpenerForTests(async () => true);

    const first = await browserPreview({
      url: "http://127.0.0.1:4173/",
      threadId: "thr-1",
    });
    expect(first.sessions).toHaveLength(1);
    expect(first.sessions[0]?.threadId).toBe("thr-1");
    const id = first.sessions[0]!.id;

    const second = await browserPreview({
      url: "http://127.0.0.1:4173/",
      threadId: "thr-2",
    });
    expect(second.sessions).toHaveLength(1);
    expect(second.sessions[0]?.id).toBe(id);
    expect(second.sessions[0]?.threadId).toBe("thr-2");
  });

  it("reuses last known url when none is provided", async () => {
    setBrowserPreviewOpenerForTests(async () => true);
    await browserPreview({ url: "http://127.0.0.1:8080/preview" });
    const r = await browserPreview();
    expect(r.url).toBe("http://127.0.0.1:8080/preview");
    expect(r.sessions).toHaveLength(1);
  });

  it("soft-fails when opener throws or returns false", async () => {
    setBrowserPreviewOpenerForTests(async () => {
      throw new Error("no display");
    });
    const failed = await browserPreview({ url: "http://127.0.0.1:3001/" });
    expect(failed).toMatchObject({
      implemented: true,
      opened: false,
      url: "http://127.0.0.1:3001/",
    });
    expect(failed.sessions).toHaveLength(1);

    setBrowserPreviewOpenerForTests(async () => false);
    const soft = await browserPreview({ url: "http://127.0.0.1:3002/" });
    expect(soft.opened).toBe(false);
    expect(soft.sessions).toHaveLength(2);
  });

  it("lists sessions via listBrowserPreviewSessions", async () => {
    setBrowserPreviewOpenerForTests(async () => true);
    expect(listBrowserPreviewSessions()).toEqual([]);
    await browserPreview({ url: "http://a.test/" });
    await browserPreview({ url: "http://b.test/" });
    expect(listBrowserPreviewSessions().map((s) => s.url)).toEqual([
      "http://a.test/",
      "http://b.test/",
    ]);
  });
});

describe("parseSimctlDevicesJson", () => {
  it("maps available simulators; skips unavailable; iPad → tablet", () => {
    const devices = parseSimctlDevicesJson(
      JSON.stringify({
        devices: {
          "com.apple.CoreSimulator.SimRuntime.iOS-18-0": [
            {
              udid: "UDID-PHONE",
              name: "iPhone 16 Pro",
              state: "Booted",
              isAvailable: true,
              deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro",
            },
            {
              udid: "UDID-PAD",
              name: "iPad Pro 13-inch",
              state: "Shutdown",
              isAvailable: true,
              deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch",
            },
            {
              udid: "UDID-GONE",
              name: "Missing runtime",
              state: "Shutdown",
              isAvailable: false,
            },
          ],
          "com.apple.CoreSimulator.SimRuntime.watchOS-11-0": [
            {
              udid: "UDID-WATCH",
              name: "Apple Watch",
              state: "Shutdown",
              isAvailable: true,
            },
          ],
        },
      }),
    );
    expect(devices).toEqual([
      {
        id: "UDID-PHONE",
        label: "iPhone 16 Pro",
        kind: "simulator",
        platform: "ios",
        online: true,
      },
      {
        id: "UDID-PAD",
        label: "iPad Pro 13-inch",
        kind: "tablet",
        platform: "ios",
        online: false,
      },
      {
        id: "UDID-WATCH",
        label: "Apple Watch",
        kind: "simulator",
        platform: "ios",
        online: false,
      },
    ]);
  });

  it("soft-fails on bad JSON", () => {
    expect(parseSimctlDevicesJson("not-json")).toEqual([]);
    expect(parseSimctlDevicesJson("{}")).toEqual([]);
  });
});

describe("parseAdbDevicesL", () => {
  it("parses phones and emulators with model labels", () => {
    const devices = parseAdbDevicesL(`List of devices attached
emulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a transport_id:1
RZ8M123ABCD            device usb:1-1 product:beyond1qlteue model:SM_G973U device:beyond1q transport_id:2
offline-serial         offline
unauthorized-1         unauthorized usb:2-1
`);
    expect(devices).toEqual([
      {
        id: "emulator-5554",
        label: "sdk gphone64 arm64",
        kind: "emulator",
        platform: "android",
        online: true,
      },
      {
        id: "RZ8M123ABCD",
        label: "SM G973U",
        kind: "phone",
        platform: "android",
        online: true,
      },
      {
        id: "offline-serial",
        label: "offline-serial",
        kind: "phone",
        platform: "android",
        online: false,
      },
      {
        id: "unauthorized-1",
        label: "unauthorized-1",
        kind: "phone",
        platform: "android",
        online: false,
      },
    ]);
  });

  it("returns empty for header-only / empty output", () => {
    expect(parseAdbDevicesL("List of devices attached\n")).toEqual([]);
    expect(parseAdbDevicesL("")).toEqual([]);
  });
});

describe("listDevices", () => {
  it("returns implemented:true with empty devices when tools are missing", async () => {
    setDevicePlatformForTests("darwin");
    setDeviceExecForTests(async () => ({ code: 127, stdout: "", stderr: "not found" }));
    expect(await listDevices()).toEqual({ devices: [], implemented: true });
  });

  it("skips iOS discovery off macOS; still lists Android when adb works", async () => {
    setDevicePlatformForTests("linux");
    const calls: string[] = [];
    setDeviceExecForTests(async (bin, args) => {
      calls.push([bin, ...args].join(" "));
      if (bin === "adb") {
        return {
          code: 0,
          stdout: "List of devices attached\nR1 device model:Pixel_8\n",
          stderr: "",
        };
      }
      return { code: 127, stdout: "", stderr: "not found" };
    });
    const r = await listDevices();
    expect(calls.some((c) => c.includes("simctl"))).toBe(false);
    expect(r).toEqual({
      implemented: true,
      devices: [
        {
          id: "R1",
          label: "Pixel 8",
          kind: "phone",
          platform: "android",
          online: true,
        },
      ],
    });
  });

  it("merges iOS simulators + Android devices from mocked exec", async () => {
    setDevicePlatformForTests("darwin");
    setDeviceExecForTests(async (bin) => {
      if (bin === "xcrun") {
        return {
          code: 0,
          stdout: JSON.stringify({
            devices: {
              runtime: [
                {
                  udid: "SIM-1",
                  name: "iPhone SE",
                  state: "Shutdown",
                  isAvailable: true,
                },
              ],
            },
          }),
          stderr: "",
        };
      }
      if (bin === "adb") {
        return {
          code: 0,
          stdout: "List of devices attached\nemulator-5554 device model:sdk_gphone64_arm64\n",
          stderr: "",
        };
      }
      return { code: 127, stdout: "", stderr: "" };
    });
    expect(await listDevices({ refresh: true })).toEqual({
      implemented: true,
      devices: [
        {
          id: "SIM-1",
          label: "iPhone SE",
          kind: "simulator",
          platform: "ios",
          online: false,
        },
        {
          id: "emulator-5554",
          label: "sdk gphone64 arm64",
          kind: "emulator",
          platform: "android",
          online: true,
        },
      ],
    });
  });

  it("never throws when exec rejects", async () => {
    setDevicePlatformForTests("darwin");
    setDeviceExecForTests(async () => {
      throw new Error("boom");
    });
    expect(await listDevices()).toEqual({ devices: [], implemented: true });
  });
});

describe("listWorkflows", () => {
  it("returns built-in documentation stubs when no workflows.json", () => {
    const missing = join(mkdtempSync(join(tmpdir(), "rig-wf-")), "missing-workflows.json");
    setWorkflowsFileForTests(missing);
    const r = listWorkflows();
    expect(r.implemented).toBe(true);
    expect(r.workflows).toEqual(BUILTIN_WORKFLOWS);
    expect(r.workflows.length).toBeGreaterThanOrEqual(2);
    expect(r.workflows.map((w) => w.id)).toEqual(
      expect.arrayContaining(["ship-pr", "handoff-agent"]),
    );
  });

  it("loads workflows.json from the data dir when present", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-wf-"));
    const path = join(dir, "workflows.json");
    writeFileSync(
      path,
      JSON.stringify({
        workflows: [
          {
            id: "custom-flow",
            name: "Custom",
            description: "From file",
            stepCount: 4,
          },
          { id: "bad", name: "" },
          { id: "ok-2", name: "Second", stepCount: -1 },
        ],
      }),
    );
    setWorkflowsFileForTests(path);
    expect(listWorkflows({ refresh: true })).toEqual({
      implemented: true,
      workflows: [
        {
          id: "custom-flow",
          name: "Custom",
          description: "From file",
          stepCount: 4,
        },
        { id: "ok-2", name: "Second", description: null, stepCount: 0 },
      ],
    });
  });

  it("falls back to built-ins when workflows.json is invalid", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-wf-"));
    const path = join(dir, "workflows.json");
    writeFileSync(path, "not-json");
    setWorkflowsFileForTests(path);
    expect(listWorkflows()).toEqual({
      implemented: true,
      workflows: BUILTIN_WORKFLOWS,
    });
  });

  it("accepts an empty workflows array from file", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-wf-"));
    const path = join(dir, "workflows.json");
    writeFileSync(path, JSON.stringify({ workflows: [] }));
    setWorkflowsFileForTests(path);
    expect(listWorkflows()).toEqual({ implemented: true, workflows: [] });
  });
});

describe("dictationStatus", () => {
  it("reports unavailable on server (no mic) by default", () => {
    setDictationCapabilityForTests("unavailable");
    const r = dictationStatus();
    expect(r.implemented).toBe(true);
    expect(r.state.status).toBe("unavailable");
    expect(r.state.transcript).toBeNull();
    expect(r.state.detail).toMatch(/desktop/i);
    expect(r.state.detail).toMatch(/microphone|mic/i);
  });

  it("reports idle when desktop Speech capability is detected — never listening", () => {
    setDictationCapabilityForTests("desktop-speech");
    const r = dictationStatus();
    expect(r).toEqual({
      implemented: true,
      state: {
        status: "idle",
        detail: expect.stringMatching(/desktop|bridge|not wired/i),
        transcript: null,
      },
    });
    expect(r.state.status).not.toBe("listening");
  });

  it("detectDictationCapability respects RIG_DESKTOP / RIG_DICTATION", () => {
    expect(detectDictationCapability({})).toBe("unavailable");
    expect(detectDictationCapability({ RIG_DESKTOP: "1" })).toBe("desktop-speech");
    expect(detectDictationCapability({ RIG_DICTATION: "1" })).toBe("desktop-speech");
  });
});

describe("threadPopOut", () => {
  it("sets group poppedOut and validates thread / group ids", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-pop-"));
    const store = new Store(join(dir, "t.db"));
    const project = store.addProject("Pop", dir);
    const thread = store.createThread(project.id, "claude", null);
    const { group } = store.createThreadGroup("Board", [thread.id]);
    expect(group.poppedOut).toBe(false);

    const r = threadPopOut(store, { threadId: thread.id, groupId: group.id });
    expect(r).toMatchObject({
      threadId: thread.id,
      groupId: group.id,
      poppedOut: true,
      implemented: true,
    });
    expect(r.group?.poppedOut).toBe(true);
    expect(store.getThreadGroup(group.id)?.poppedOut).toBe(true);

    const threadOnly = threadPopOut(store, { threadId: thread.id });
    expect(threadOnly.groupId).toBeNull();
    expect(threadOnly.group).toBeUndefined();

    expect(() => threadPopOut(store, {})).toThrow(/threadId or groupId/i);
    expect(() => threadPopOut(store, { threadId: "missing" })).toThrow(/not found/i);
    expect(() => threadPopOut(store, { groupId: "missing" })).toThrow(/not found/i);
  });
});
