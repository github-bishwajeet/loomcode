import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pushRegister, pushStatus, pushTest, pushUnregister } from "../src/push.js";
import { Store } from "../src/store.js";

function store() {
  const dir = mkdtempSync(join(tmpdir(), "rig-push-"));
  return new Store(join(dir, "t.db"));
}

describe("push local registry", () => {
  it("status starts empty with local_registry delivery", () => {
    const s = store();
    expect(pushStatus(s)).toEqual({
      devices: [],
      implemented: true,
      delivery: "local_registry",
      detail: expect.stringMatching(/APNs|FCM/i),
    });
  });

  it("register / upsert by token / unregister persists in SQLite", () => {
    const s = store();
    const first = pushRegister(s, { platform: "ios", token: " tok-a " });
    expect(first.created).toBe(true);
    expect(first.implemented).toBe(true);
    expect(first.device).toMatchObject({
      platform: "ios",
      token: "tok-a",
      id: expect.any(String),
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
    });

    const again = pushRegister(s, { platform: "android", token: "tok-a" });
    expect(again.created).toBe(false);
    expect(again.device.id).toBe(first.device.id);
    expect(again.device.platform).toBe("android");
    expect(again.device.updatedAt).toBeGreaterThanOrEqual(first.device.updatedAt);

    const second = pushRegister(s, { platform: "web", token: "tok-b" });
    expect(second.created).toBe(true);
    expect(pushStatus(s).devices).toHaveLength(2);

    expect(pushUnregister(s, { deviceId: first.device.id })).toEqual({
      deviceId: first.device.id,
      deleted: true,
      implemented: true,
    });
    expect(pushStatus(s).devices.map((d) => d.token)).toEqual(["tok-b"]);

    expect(() => pushUnregister(s, { deviceId: first.device.id })).toThrow(/not found/i);
  });

  it("push.test returns would-send without sending", () => {
    const s = store();
    const empty = pushTest(s);
    expect(empty).toEqual({
      wouldSend: [],
      sent: false,
      implemented: true,
      detail: expect.stringMatching(/No registered/i),
    });

    const { device } = pushRegister(s, { platform: "ios", token: "abc" });
    const sim = pushTest(s, { title: "Hello", body: "World" });
    expect(sim.sent).toBe(false);
    expect(sim.implemented).toBe(true);
    expect(sim.wouldSend).toEqual([
      { deviceId: device.id, platform: "ios", title: "Hello", body: "World" },
    ]);
    expect(sim.detail).toMatch(/not sent|APNs|FCM/i);
  });

  it("rejects blank token", () => {
    const s = store();
    expect(() => pushRegister(s, { platform: "ios", token: "   " })).toThrow(/token/i);
  });
});
