import { RelaySession, randomBytes } from "@rigcode/contracts/relay";
import { describe, expect, it } from "vitest";
import { isTailnetAddress } from "../src/pairing.js";

async function pair(secret = randomBytes(32)) {
  const c = randomBytes(32);
  const h = randomBytes(32);
  return {
    phone: await RelaySession.create(secret, c, h, "client"),
    mac: await RelaySession.create(secret, c, h, "host"),
  };
}

describe("relay encryption", () => {
  it("round-trips in order both ways", async () => {
    const { phone, mac } = await pair();
    const frames = await Promise.all(["a", "b", "c"].map((t) => phone.seal(t)));
    expect(await Promise.all(frames.map((f) => mac.open(f)))).toEqual(["a", "b", "c"]);
    expect(await phone.open(await mac.seal("snapshot"))).toBe("snapshot");
  });

  it("rejects a wrong key, tampering, replays and reordering", async () => {
    const secret = randomBytes(32);
    const { phone, mac } = await pair(secret);
    const other = (await pair()).mac;
    const f1 = await phone.seal("approve");
    await expect(other.open(f1)).rejects.toThrow();

    const bad = f1.slice();
    bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 1;
    await expect(mac.open(bad)).rejects.toThrow();

    expect(await mac.open(f1)).toBe("approve");
    await expect(mac.open(f1)).rejects.toThrow(/order/); // replayed

    const f2 = await phone.seal("two");
    const f3 = await phone.seal("three");
    await expect(mac.open(f3)).rejects.toThrow(/order/);
    expect(await mac.open(f2)).toBe("two");
  });

  it("a recorded session doesn't decrypt in a new one", async () => {
    const secret = randomBytes(32);
    const c = randomBytes(32);
    const phone = await RelaySession.create(secret, c, randomBytes(32), "client");
    const recorded = await phone.seal("turn.send");
    // Same phone nonce replayed, but the Mac picks a fresh nonce for every session.
    const mac = await RelaySession.create(secret, c, randomBytes(32), "host");
    await expect(mac.open(recorded)).rejects.toThrow();
  });
});

describe("Tailscale addresses", () => {
  it("recognizes 100.64.0.0/10 only", () => {
    expect(isTailnetAddress("100.101.5.7")).toBe(true);
    expect(isTailnetAddress("100.64.0.1")).toBe(true);
    expect(isTailnetAddress("100.127.255.255")).toBe(true);
    expect(isTailnetAddress("100.63.1.1")).toBe(false);
    expect(isTailnetAddress("100.128.1.1")).toBe(false);
    expect(isTailnetAddress("192.168.1.5")).toBe(false);
  });
});
