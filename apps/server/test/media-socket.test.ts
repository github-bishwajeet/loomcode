import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "rig-media-"));
process.env.RIG_DATA_DIR = dir;
const { mediaOverSocket } = await import("../src/files.js");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const id = "0f8fad5b-d9cb-469f-a165-70867728950e.png";

beforeAll(() => {
  mkdirSync(join(dir, "attachments"), { recursive: true });
  writeFileSync(join(dir, "attachments", id), PNG);
  writeFileSync(join(dir, "shot.png"), PNG);
  writeFileSync(join(dir, "page.html"), "<h1>hi</h1>");
  writeFileSync(join(dir, "notes.txt"), "secret");
});
afterAll(() => {});

describe("media over the socket (relay)", () => {
  it("sends attachments and local images", () => {
    expect(mediaOverSocket(`/__rig/attachments/${id}`)).toEqual({
      contentType: "image/png",
      base64: PNG.toString("base64"),
    });
    const local = mediaOverSocket(
      `/__rig/local-file?${new URLSearchParams({ path: join(dir, "shot.png") })}`,
    );
    expect(local?.contentType).toBe("image/png");
  });

  it("sends nothing that isn't an image the HTTP routes would serve", () => {
    expect(mediaOverSocket("/__rig/attachments/../../etc/passwd")).toBeNull();
    expect(mediaOverSocket(`/__rig/local-file?path=${join(dir, "page.html")}`)).toBeNull();
    expect(mediaOverSocket(`/__rig/local-file?path=${join(dir, "notes.txt")}`)).toBeNull();
    expect(mediaOverSocket("/etc/passwd")).toBeNull();
  });
});
