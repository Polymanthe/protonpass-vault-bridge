/**
 * API compatible HashiCorp Vault KV v2, en lecture seule. Aucune API propre à un environnement
 * (Bun.*, process.env) : configuration et adaptateurs sont injectés par le point de composition.
 */
import { Hono } from "hono";
import { timingSafeEqual } from "hono/utils/buffer";
import { SourceError, type SourceErrorKind } from "./domain/errors.ts";
import type { Logger } from "./ports/logger.ts";
import type { SecretSource } from "./ports/secret-source.ts";
import { checkAccess } from "./usecases/check-access.ts";
import { listKeys } from "./usecases/list-keys.ts";
import { createLoadCatalog } from "./usecases/load-catalog.ts";
import { readSecret } from "./usecases/read-secret.ts";

export interface AppDeps {
  source: SecretSource;
  logger: Logger;
  /** Token attendu dans X-Vault-Token. */
  token: string;
  /** « KV Mount » côté client. */
  mount?: string;
  /** Sous les 15 s au bout desquelles Dokploy abandonne. */
  timeoutMs?: number;
}

const MIN_TOKEN_LENGTH = 32;

const SOURCE_ERROR_STATUS = {
  invalid_response: 502,
  unauthorized: 503,
  unavailable: 503,
  timeout: 504,
} as const satisfies Record<SourceErrorKind, number>;

/** Format d'erreur de Vault. */
const errors = (...messages: string[]) => ({ errors: messages });

/** Segments décodés après le préfixe, ou undefined si l'encodage est invalide. */
const segmentsAfter = (url: string, prefix: string): string[] | undefined => {
  const rest = new URL(url).pathname.slice(prefix.length).replace(/^\/|\/$/g, "");
  if (rest === "") return [];
  try {
    return rest.split("/").map(decodeURIComponent);
  } catch {
    return undefined;
  }
};

export const createApp = ({
  source,
  logger,
  token,
  mount = "secret",
  timeoutMs = 12_000,
}: AppDeps) => {
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`Le token doit faire au moins ${MIN_TOKEN_LENGTH} caractères`);
  }
  if (!/^[\w-]+$/.test(mount)) {
    throw new Error("Le mount ne peut contenir que des lettres, des chiffres, _ et -");
  }

  const loadCatalog = createLoadCatalog({ source, logger, timeoutMs });
  const dataPrefix = `/v1/${mount}/data`;
  const metadataPrefix = `/v1/${mount}/metadata`;

  const app = new Hono();

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.use("/v1/*", async (c, next) => {
    const startedAt = performance.now();
    await next();
    c.header("Cache-Control", "no-store");
    logger.info("request", {
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      durationMs: Math.round(performance.now() - startedAt),
    });
  });

  app.use("/v1/*", async (c, next) => {
    if (!(await timingSafeEqual(c.req.header("X-Vault-Token") ?? "", token))) {
      return c.json(errors("permission denied"), 403);
    }
    if (c.req.method !== "GET") return c.json(errors("unsupported operation"), 405);
    return next();
  });

  app.get("/v1/auth/token/lookup-self", async (c) => {
    await checkAccess(loadCatalog);
    return c.json({ data: { display_name: "protonpass-vault-bridge", policies: ["read-only"] } });
  });

  app.get(`${dataPrefix}/*`, async (c) => {
    const path = segmentsAfter(c.req.url, dataPrefix);
    if (!path) return c.json(errors("invalid path encoding"), 400);

    const result = await readSecret(loadCatalog, path);
    switch (result.status) {
      case "found":
        return c.json({ data: { data: result.data } });
      case "not_found":
        return c.json(errors(), 404);
      case "conflict":
        return c.json(errors("duplicate item or field in the vault"), 409);
    }
  });

  // "/metadata/*" couvre aussi "/metadata" dans Hono.
  app.get(`${metadataPrefix}/*`, async (c) => {
    if (c.req.query("list") !== "true") return c.json(errors("only list=true is supported"), 400);
    const folder = segmentsAfter(c.req.url, metadataPrefix);
    if (!folder) return c.json(errors("invalid path encoding"), 400);

    const keys = await listKeys(loadCatalog, folder);
    return keys.length > 0 ? c.json({ data: { keys } }) : c.json(errors(), 404);
  });

  app.notFound((c) => c.json(errors(), 404));

  app.onError((error, c) => {
    if (error instanceof SourceError) {
      logger.error("source_error", { kind: error.kind, message: error.message });
      return c.json(errors(`secret source: ${error.kind}`), SOURCE_ERROR_STATUS[error.kind]);
    }
    // Le message d'une erreur imprévue pourrait contenir une valeur : on ne logue que son nom.
    logger.error("unexpected_error", { name: error.name });
    return c.json(errors("internal error"), 500);
  });

  return app;
};
