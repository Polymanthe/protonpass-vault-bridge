import { describe, expect, test } from "bun:test";
import { createPassCliEnv } from "../src/adapters/pass-cli-env.ts";
import { loadConfig } from "../src/config.ts";

const required = {
  BRIDGE_TOKEN: "test-token-0123456789-0123456789",
  PROTON_PASS_PERSONAL_ACCESS_TOKEN: "pst_abc::key",
};

describe("loadConfig", () => {
  test("applies the defaults, also to empty variables", () => {
    expect(loadConfig({ ...required, KV_MOUNT: "", OTHER: "x" })).toEqual({
      ...required,
      PROTON_VAULT_NAME: "Dokploy",
      KV_MOUNT: "secret",
      CACHE_TTL_SECONDS: 30,
      PORT: 8200,
    });
  });

  test("names every problem at once", () => {
    expect(() => loadConfig({ KV_MOUNT: "a/b", CACHE_TTL_SECONDS: "soon" })).toThrow(
      /BRIDGE_TOKEN is required.*PROTON_PASS_PERSONAL_ACCESS_TOKEN is required.*KV_MOUNT.*CACHE_TTL_SECONDS/,
    );
  });

  test("never quotes a value", () => {
    const load = () =>
      loadConfig({ BRIDGE_TOKEN: "too-short", PROTON_PASS_PERSONAL_ACCESS_TOKEN: "leak" });
    expect(load).toThrow("at least 32 characters");
    expect(load).not.toThrow(/too-short|leak/);
  });
});

test("pass-cli inherits neither the tokens nor the user's session", () => {
  const env = createPassCliEnv(
    { ...required, PATH: "/bin", PROTON_PASS_SESSION_DIR: "/home/me", PASS_LOG_LEVEL: "trace" },
    "/tmp/session",
  );
  expect(env).toEqual({
    PATH: "/bin",
    PROTON_PASS_SESSION_DIR: "/tmp/session",
    PROTON_PASS_KEY_PROVIDER: "fs",
    PROTON_PASS_DISABLE_TELEMETRY: "1",
  });
});
