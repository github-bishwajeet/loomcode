import { describe, expect, it } from "vitest";
import { isLockedOut, isLoopbackAddress, recordFailure, sameSecret } from "../src/http.js";

describe("LAN sign-in", () => {
  it("decides 'local' from the socket address, not a header", () => {
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("192.168.1.20")).toBe(false);
    expect(isLoopbackAddress("::ffff:192.168.1.20")).toBe(false);
    expect(isLoopbackAddress("")).toBe(false);
    expect(isLoopbackAddress("127.0.0.1.evil")).toBe(false);
  });

  it("compares the pairing code exactly", () => {
    expect(sameSecret("abcDEF123456", "abcDEF123456")).toBe(true);
    expect(sameSecret("abcDEF123456", "abcDEF12345")).toBe(false);
    expect(sameSecret("", "abcDEF123456")).toBe(false);
  });

  it("locks an address out after repeated wrong codes, then lets it try again", () => {
    const ip = "10.9.8.7";
    const t = 1_000_000;
    for (let i = 0; i < 9; i++) recordFailure(ip, t);
    expect(isLockedOut(ip, t)).toBe(false);
    recordFailure(ip, t);
    expect(isLockedOut(ip, t + 1000)).toBe(true);
    expect(isLockedOut("10.9.8.6", t + 1000)).toBe(false);
    expect(isLockedOut(ip, t + 5 * 60_000 + 1)).toBe(false);
  });
});
