import { describe, expect, it } from "vitest";
import { listExternalSessions, SYNC_SOURCES } from "../src/sync/index.js";
import { clip } from "../src/sync/util.js";

describe("sync", () => {
  it("clips titles", () => {
    expect(clip("short")).toBe("short");
    expect(clip("a".repeat(100), 20).endsWith("…")).toBe(true);
  });

  it("lists every source without throwing", () => {
    const result = listExternalSessions(new Set());
    expect(result.sources.map((s) => s.id).sort()).toEqual([...SYNC_SOURCES].sort());
    for (const s of result.sources) {
      expect(s.count).toBeGreaterThanOrEqual(0);
      expect(typeof s.available).toBe("boolean");
    }
    for (const session of result.sessions) {
      expect(session.cwd.length).toBeGreaterThan(0);
      expect(session.title.length).toBeGreaterThan(0);
      expect(SYNC_SOURCES).toContain(session.source);
    }
  });

  it("marks already-imported sessions", () => {
    const first = listExternalSessions(new Set());
    const withId = first.sessions.find((s) => s.sessionId);
    if (!withId?.sessionId) return;
    const second = listExternalSessions(new Set([withId.sessionId]));
    const match = second.sessions.find((s) => s.sessionId === withId.sessionId);
    expect(match?.alreadyImported).toBe(true);
  });
});
