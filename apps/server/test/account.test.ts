import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountStatus, clearAccount, linkAccount, loadAccount } from "../src/account.js";

describe("account", () => {
  const prev = process.env.RIG_DATA_DIR;
  beforeEach(() => {
    process.env.RIG_DATA_DIR = mkdtempSync(join(tmpdir(), "rig-account-"));
    clearAccount();
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.RIG_DATA_DIR;
    else process.env.RIG_DATA_DIR = prev;
  });

  it("links and clears a local account", () => {
    expect(loadAccount()).toBeNull();
    const linked = linkAccount({
      userId: "user_abc",
      email: "a@b.co",
      name: "A",
      provider: "oauth_google",
    });
    expect(linked.userId).toBe("user_abc");
    expect(loadAccount()?.email).toBe("a@b.co");
    clearAccount();
    expect(loadAccount()).toBeNull();
    expect(accountStatus().account).toBeNull();
  });
});
