import { SourceError } from "../domain/errors.ts";
import type { Secret } from "../domain/secret.ts";
import type { SecretSource } from "../ports/secret-source.ts";

export interface CachedSecretSourceOptions {
  source: SecretSource;
  ttlMs: number;
  /** Limit for the shared load, longer than a request's so that a slow load still fills the cache. */
  loadTimeoutMs?: number;
  now?: () => number;
}

const FIRST_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 60_000;

/**
 * Short-lived cache in front of any source, with a single load at a time. A stale value is never
 * served when the source fails: the failure is, for a delay that doubles each time, so that a
 * client that insists does not hammer the source (Proton could block the account).
 */
export class CachedSecretSource implements SecretSource {
  readonly #source: SecretSource;
  readonly #ttlMs: number;
  readonly #loadTimeoutMs: number;
  readonly #now: () => number;
  #cached: { secrets: readonly Secret[]; expiresAt: number } | undefined;
  #loading: Promise<readonly Secret[]> | undefined;
  #failure: { error: unknown; count: number; retryAt: number } | undefined;

  constructor(options: CachedSecretSourceOptions) {
    this.#source = options.source;
    this.#ttlMs = options.ttlMs;
    this.#loadTimeoutMs = options.loadTimeoutMs ?? 30_000;
    this.#now = options.now ?? Date.now;
  }

  async load(signal: AbortSignal): Promise<readonly Secret[]> {
    const aborted = () => new SourceError("timeout", "Load aborted");
    if (signal.aborted) throw aborted();
    if (this.#cached && this.#now() < this.#cached.expiresAt) return this.#cached.secrets;
    if (this.#failure && this.#now() < this.#failure.retryAt) throw this.#failure.error;

    this.#loading ??= this.#refresh().finally(() => {
      this.#loading = undefined;
    });
    const loading = this.#loading;

    // A caller that gives up does not cancel the load the others are waiting for.
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(aborted());
      signal.addEventListener("abort", onAbort, { once: true });
      loading.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  async #refresh(): Promise<readonly Secret[]> {
    this.#cached = undefined;
    // Freshness counts from the start of the read, not from its end.
    const startedAt = this.#now();
    try {
      const secrets = await this.#source.load(AbortSignal.timeout(this.#loadTimeoutMs));
      this.#cached = { secrets, expiresAt: startedAt + this.#ttlMs };
      this.#failure = undefined;
      return secrets;
    } catch (error) {
      const count = (this.#failure?.count ?? 0) + 1;
      const delay = Math.min(FIRST_RETRY_DELAY_MS * 2 ** (count - 1), MAX_RETRY_DELAY_MS);
      this.#failure = { error, count, retryAt: this.#now() + delay };
      throw error;
    }
  }
}
