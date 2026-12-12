import { describe, expect, it } from "vitest";
import { shellEnv } from "../src/terminals.js";

describe("terminal environment", () => {
  it("drops variables only Rig's own processes need", () => {
    const env = shellEnv({
      PATH: "/usr/bin",
      HOME: "/Users/x",
      ELECTRON_RUN_AS_NODE: "1",
      RIG_DATA_DIR: "/tmp/rig",
      npm_config_prefix: "/x",
    });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/Users/x" });
  });
});
