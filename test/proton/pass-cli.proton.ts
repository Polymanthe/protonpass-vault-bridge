/**
 * The SecretSource contract against a real Proton vault. Not part of `task test`:
 * see "Testing against Proton" in the README.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunCommandRunner } from "../../src/adapters/bun-command-runner.ts";
import { createPassCliEnv } from "../../src/adapters/pass-cli-env.ts";
import { PassCliSecretSource } from "../../src/adapters/pass-cli-secret-source.ts";
import { bridgeTestVault } from "../fakes/secrets.ts";

setDefaultTimeout(30_000);

const personalAccessToken = process.env.PROTON_PASS_PERSONAL_ACCESS_TOKEN?.trim();
if (!personalAccessToken) throw new Error("PROTON_PASS_PERSONAL_ACCESS_TOKEN is required");

const sessionDir = await mkdtemp(join(tmpdir(), "protonpass-vault-bridge-test-"));
const runner = new BunCommandRunner("pass-cli", createPassCliEnv(process.env, sessionDir));
const signal = () => AbortSignal.timeout(20_000);
const source = (options: { vaultName?: string; token?: string } = {}) =>
  new PassCliSecretSource({
    runner,
    vaultName: options.vaultName ?? "BridgeContract",
    personalAccessToken: options.token ?? personalAccessToken,
  });

afterAll(async () => {
  await runner.run(["logout"], { signal: signal() });
  await rm(sessionDir, { recursive: true, force: true });
});

describe("real Proton vault", () => {
  test("returns the whole vault, folders included", async () => {
    const secrets = await source().load(signal());
    const sorted = [...secrets].sort((a, b) => a.path.length - b.path.length);
    expect(sorted).toEqual(bridgeTestVault);
  });

  test("recovers from a session that is gone", async () => {
    const reused = source();
    await reused.load(signal());
    await runner.run(["logout", "--force"], { signal: signal() });
    expect(await reused.load(signal())).toHaveLength(2);
  });

  test("reports an unknown vault", async () => {
    const loading = source({ vaultName: "does-not-exist" }).load(signal());
    await expect(loading).rejects.toMatchObject({ kind: "unauthorized" });
  });

  test("reports a refused token", async () => {
    // Well-formed, but unknown to Proton.
    const token = `pst_${"0".repeat(64)}::${"A".repeat(43)}`;
    await expect(source({ token }).load(signal())).rejects.toMatchObject({ kind: "unauthorized" });
  });
});
