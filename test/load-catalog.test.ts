import { describe, expect, test } from "bun:test";
import type { SourceError } from "../src/domain/errors.ts";
import { checkAccess } from "../src/usecases/check-access.ts";
import { listKeys } from "../src/usecases/list-keys.ts";
import { createLoadCatalog } from "../src/usecases/load-catalog.ts";
import { readSecret } from "../src/usecases/read-secret.ts";
import { InMemorySecretSource } from "./fakes/in-memory-secret-source.ts";
import { RecordingLogger } from "./fakes/recording-logger.ts";
import { bridgeTestVault, secret } from "./fakes/secrets.ts";

const setup = (source = new InMemorySecretSource(bridgeTestVault)) => {
  const logger = new RecordingLogger();
  return { source, logger, load: createLoadCatalog({ source, logger, timeoutMs: 1_000 }) };
};

describe("use cases", () => {
  test("reads, lists and checks access", async () => {
    const { load } = setup();
    expect((await readSecret(load, ["apps", "n8n"])).status).toBe("found");
    expect(await listKeys(load, [])).toEqual(["apps/", "blog"]);
    expect(await checkAccess(load)).toBeUndefined();
  });

  test("propagates a source failure", async () => {
    const { load } = setup(new InMemorySecretSource([], "unauthorized"));
    await expect(checkAccess(load)).rejects.toMatchObject({ kind: "unauthorized" });
  });

  test("sees changes in the vault", async () => {
    const { load, source } = setup();
    await load();
    source.secrets = [secret(["new"])];
    expect(await listKeys(load, [])).toEqual(["new"]);
  });
});

describe("reporting", () => {
  test("reports a skipped item once, then again if the list changes", async () => {
    const { load, source, logger } = setup(new InMemorySecretSource([secret(["a/b"])]));
    await load();
    source.secrets = [secret(["a/b"])];
    await load();
    expect(logger.events("warn")).toEqual(["unaddressable_path"]);
    source.secrets = [secret(["a/b"]), secret(["c}"])];
    await load();
    expect(logger.events("warn")).toHaveLength(3);
  });
});

describe("deadline", () => {
  test("gives up on and aborts a source that does not respond", async () => {
    let signal: AbortSignal | undefined;
    const load = createLoadCatalog({
      source: {
        load: (s) => {
          signal = s;
          return new Promise(() => {});
        },
      },
      logger: new RecordingLogger(),
      timeoutMs: 20,
    });
    const error = await load().catch((e: unknown) => e);
    expect((error as SourceError).kind).toBe("timeout");
    expect(signal?.aborted).toBe(true);
  });
});
