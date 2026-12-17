import { describe, expect, it } from "vitest";
import { escapeCmdArg, needsShell, spawnTarget } from "../src/agents/win-spawn.js";

describe("Windows .cmd spawning", () => {
  it("only wraps .cmd and .bat files on Windows", () => {
    expect(needsShell("C:\\npm\\codex.cmd", "win32")).toBe(true);
    expect(needsShell("C:\\npm\\codex.BAT", "win32")).toBe(true);
    expect(needsShell("C:\\bin\\claude.exe", "win32")).toBe(false);
    expect(needsShell("/usr/local/bin/codex.cmd", "darwin")).toBe(false);
    expect(spawnTarget("/bin/codex", ["app-server"], "darwin")).toEqual({
      command: "/bin/codex",
      args: ["app-server"],
    });
  });

  it("escapes every cmd.exe metacharacter so a prompt can't run commands", () => {
    const evil = 'hi" & del /q C:\\* | calc %PATH% ^ !x! (a) <b> `c`';
    const out = escapeCmdArg(evil, true);
    // No metacharacter is left without its ^ escape.
    expect(out.replace(/\^\^\^./g, "")).not.toMatch(/[&|<>()%!^"`]/);
    expect(out).toContain("^^^&");
  });

  it("goes through cmd.exe with verbatim arguments", () => {
    const t = spawnTarget("C:\\npm\\codex.cmd", ["app-server"], "win32");
    expect(t.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(t.windowsVerbatimArguments).toBe(true);
    expect(t.args[3]).toBe('"C:\\npm\\codex.cmd ^^^"app-server^^^""');
  });
});
