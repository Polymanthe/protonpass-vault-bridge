import { Catalog } from "../domain/catalog.ts";
import { SourceError } from "../domain/errors.ts";
import type { Secret } from "../domain/secret.ts";
import type { Logger } from "../ports/logger.ts";
import type { SecretSource } from "../ports/secret-source.ts";

export interface LoadCatalogDeps {
  source: SecretSource;
  logger: Logger;
  timeoutMs: number;
}

export type LoadCatalog = () => Promise<Catalog>;

/** Enforces the deadline even if the source ignores the abort signal. */
const loadWithin = async (source: SecretSource, timeoutMs: number) => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new SourceError("timeout", `No response from the source within ${timeoutMs} ms`));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([source.load(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
};

/** Loads the vault and reports skipped items, once for as long as the list stays the same. */
export const createLoadCatalog = ({ source, logger, timeoutMs }: LoadCatalogDeps): LoadCatalog => {
  let last: { secrets: readonly Secret[]; catalog: Catalog } | undefined;
  let reported = "[]";

  return async () => {
    const secrets = await loadWithin(source, timeoutMs);
    if (last?.secrets === secrets) return last.catalog;

    const catalog = new Catalog(secrets);
    last = { secrets, catalog };

    const issues = JSON.stringify(catalog.issues);
    if (issues !== reported) {
      reported = issues;
      for (const { kind, ...names } of catalog.issues) logger.warn(kind, names);
    }
    return catalog;
  };
};
