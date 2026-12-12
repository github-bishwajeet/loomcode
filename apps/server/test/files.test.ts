import { describe, expect, it } from "vitest";
import { attachmentFile, score } from "../src/files.js";

describe("file mentions", () => {
  it("ranks file-name matches above deep path matches", () => {
    const paths = ["src/components/Markdown.tsx", "docs/markers/main.md", "src/main.ts"];
    const ranked = paths
      .map((p) => [p, score(p, "main")] as const)
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1]);
    expect(ranked[0]?.[0]).toBe("src/main.ts");
    expect(score("src/app.ts", "zzz")).toBe(0);
  });
});

describe("attachments", () => {
  it("only serves Rig's own file names", () => {
    expect(attachmentFile("3f2a9c1e-0000-4000-8000-1234567890ab.png")).toMatch(/attachments/);
    expect(attachmentFile("../rig.db")).toBeNull();
    expect(attachmentFile("x.png")).toBeNull();
  });
});
