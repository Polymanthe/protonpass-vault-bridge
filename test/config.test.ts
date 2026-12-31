import { describe, expect, test } from "bun:test";
import { createPassCliEnv } from "../src/adapters/pass-cli-env.ts";
import { loadConfig } from "../src/config.ts";

const required = {
  BRIDGE_TOKEN: "test-token-0123456789-0123456789",
  PROTON_PASS_PERSONAL_ACCESS_TOKEN: "pst_abc::key",
};

const noFile = () => {
  throw new Error("ENOENT");
};

describe("loadConfig", () => {
  test("applies the defaults, also to empty variables", () => {
    const { readProtonToken, ...config } = loadConfig({ ...required, KV_MOUNT: "" }, noFile);
    expect(readProtonToken()).toBe("pst_abc::key");
    expect(config).toEqual({
      bridgeToken: required.BRIDGE_TOKEN,
      vaultName: "Dokploy",
      kvMount: "secret",
      cacheTtlSeconds: 30,
      port: 8200,
    });
  });

  test("names every problem at once", () => {
    expect(() => loadConfig({ KV_MOUNT: "a/b", CACHE_TTL_SECONDS: "soon" }, noFile)).toThrow(
      /BRIDGE_TOKEN is required.*PROTON_PASS_PERSONAL_ACCESS_TOKEN is required.*KV_MOUNT.*CACHE_TTL_SECONDS/,
    );
  });

  test("never quotes a value", () => {
    const load = () =>
      loadConfig({ BRIDGE_TOKEN: "too-short", PROTON_PASS_PERSONAL_ACCESS_TOKEN: "leak" }, noFile);
    expect(load).toThrow("at least 32 characters");
    expect(load).not.toThrow(/too-short|leak/);
  });

  test("rejects a long but predictable bridge token", () => {
    const load = () => loadConfig({ ...required, BRIDGE_TOKEN: "a".repeat(64) }, noFile);
    expect(load).toThrow("too predictable");
  });

  test("accepts what `openssl rand -hex 32` generates", () => {
    for (let i = 0; i < 1_000; i++) {
      const BRIDGE_TOKEN = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
      expect(() => loadConfig({ ...required, BRIDGE_TOKEN }, noFile)).not.toThrow();
    }
  });
});

describe("secrets in files", () => {
  const inFiles = {
    BRIDGE_TOKEN_FILE: "/run/secrets/bridge-token",
    PROTON_PASS_PERSONAL_ACCESS_TOKEN_FILE: "/run/secrets/proton-token",
  };

  test("reads both, and the Proton token again on every call", () => {
    const files: Record<string, string> = {
      "/run/secrets/bridge-token": `${required.BRIDGE_TOKEN}\n`,
      "/run/secrets/proton-token": "pst_abc::key\n",
    };
    const config = loadConfig(inFiles, (path) => files[path] ?? noFile());
    expect(config.bridgeToken).toBe(required.BRIDGE_TOKEN);
    expect(config.readProtonToken()).toBe("pst_abc::key");
    files["/run/secrets/proton-token"] = "pst_def::key\n";
    expect(config.readProtonToken()).toBe("pst_def::key");
  });

  test("reports a file that cannot be read, without its content being called missing", () => {
    const load = () => loadConfig(inFiles, noFile);
    expect(load).toThrow(/BRIDGE_TOKEN_FILE cannot be read.*ACCESS_TOKEN_FILE cannot be read/);
    expect(load).not.toThrow("is required");
  });

  test("refuses a secret set twice", () => {
    expect(() => loadConfig({ ...required, ...inFiles }, () => "x")).toThrow(
      "BRIDGE_TOKEN and BRIDGE_TOKEN_FILE are both set",
    );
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
