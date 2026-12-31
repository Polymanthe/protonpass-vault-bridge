/** Composition root for Bun. */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunCommandRunner } from "./adapters/bun-command-runner.ts";
import { CachedSecretSource } from "./adapters/cached-secret-source.ts";
import { createJsonLogger } from "./adapters/json-logger.ts";
import { createPassCliEnv } from "./adapters/pass-cli-env.ts";
import { PassCliSecretSource } from "./adapters/pass-cli-secret-source.ts";
import { createApp } from "./app.ts";
import { type Config, loadConfig } from "./config.ts";
import { SourceError } from "./domain/errors.ts";

const logger = createJsonLogger();

const readConfig = (): Config => {
  try {
    return loadConfig(process.env);
  } catch (error) {
    logger.error("invalid_configuration", { message: (error as Error).message });
    process.exit(1);
  }
};

const config = readConfig();
const sessionDir = await mkdtemp(join(tmpdir(), "protonpass-vault-bridge-"));

const source = new CachedSecretSource({
  source: new PassCliSecretSource({
    runner: new BunCommandRunner("pass-cli", createPassCliEnv(process.env, sessionDir)),
    vaultName: config.PROTON_VAULT_NAME,
    personalAccessToken: config.PROTON_PASS_PERSONAL_ACCESS_TOKEN,
  }),
  ttlMs: config.CACHE_TTL_SECONDS * 1000,
});

const app = createApp({ source, logger, token: config.BRIDGE_TOKEN, mount: config.KV_MOUNT });

const server = Bun.serve({
  port: config.PORT,
  fetch: app.fetch,
  // Bun's default, 10 s, would cut a request off before the app's own 12 s deadline.
  idleTimeout: 30,
});
logger.info("listening", { port: server.port });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    logger.info("stopping", { signal });
    server.stop().finally(() => process.exit(0));
  });
}

// Preload, so that a wrong token or vault name shows up in the logs at startup.
try {
  const secrets = await source.load(new AbortController().signal);
  logger.info("vault_loaded", { items: secrets.length });
} catch (error) {
  logger.error(
    "vault_unavailable",
    error instanceof SourceError ? { kind: error.kind, message: error.message } : {},
  );
}
