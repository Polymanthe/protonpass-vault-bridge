import { SourceError } from "../domain/errors.ts";
import type { Secret } from "../domain/secret.ts";
import type { SecretSource } from "../ports/secret-source.ts";
import type { CommandResult, CommandRunner } from "./command-runner.ts";
import { parseItemList } from "./pass-cli-items.ts";

export interface PassCliSecretSourceOptions {
  runner: CommandRunner;
  vaultName: string;
  /** Called at every login. May throw. */
  readToken: () => string;
  /** Proton ends token sessions after 2 h. */
  sessionMaxAgeMs?: number;
  now?: () => number;
}

/**
 * pass-cli exits with code 1 for every error, so the only hint is its stderr. It is matched
 * against known phrases and never copied into a message.
 */
const loginError = (stderr: string): SourceError =>
  /invalid, expired or has been deleted|failed to parse personal access token|not included in your/i.test(
    stderr,
  )
    ? new SourceError("unauthorized", "Login refused: check the Proton token and its expiration")
    : new SourceError("unavailable", "Could not log in to Proton");

/** Errors that logging in again would not fix. */
const permanentListError = (stderr: string): SourceError | undefined => {
  if (/could not find vault/i.test(stderr)) {
    return new SourceError(
      "unauthorized",
      "Vault not found: check its name and the token's access",
    );
  }
  if (/agent session/i.test(stderr)) {
    return new SourceError(
      "unauthorized",
      "Agent tokens cannot read a whole vault: use a regular one",
    );
  }
  return undefined;
};

/** Reads a whole vault with the official CLI. Loads must not overlap: see CachedSecretSource. */
export class PassCliSecretSource implements SecretSource {
  readonly #runner: CommandRunner;
  readonly #vaultName: string;
  readonly #readToken: () => string;
  readonly #sessionMaxAgeMs: number;
  readonly #now: () => number;
  #loggedInAt: number | undefined;

  constructor(options: PassCliSecretSourceOptions) {
    this.#runner = options.runner;
    this.#vaultName = options.vaultName;
    this.#readToken = options.readToken;
    this.#sessionMaxAgeMs = options.sessionMaxAgeMs ?? 100 * 60_000;
    this.#now = options.now ?? Date.now;
  }

  async load(signal: AbortSignal): Promise<readonly Secret[]> {
    const hadSession =
      this.#loggedInAt !== undefined && this.#now() - this.#loggedInAt < this.#sessionMaxAgeMs;
    if (!hadSession) await this.#login(signal);

    let result = await this.#list(signal);
    if (result.exitCode !== 0 && hadSession && !permanentListError(result.stderr)) {
      // The session may have died early: log in again and retry, once.
      await this.#login(signal);
      result = await this.#list(signal);
    }
    if (result.exitCode !== 0) {
      this.#loggedInAt = undefined;
      throw (
        permanentListError(result.stderr) ??
        new SourceError("unavailable", "Could not read the vault from Proton")
      );
    }
    return parseItemList(result.stdout);
  }

  /** `login` refuses to replace a local session, even a dead one: always log out first. */
  async #login(signal: AbortSignal): Promise<void> {
    this.#loggedInAt = undefined;
    let token: string;
    try {
      token = this.#readToken();
    } catch {
      throw new SourceError("unauthorized", "The Proton token could not be read");
    }
    await this.#run(["logout", "--force"], signal);
    const startedAt = this.#now();
    const result = await this.#run(["login"], signal, {
      PROTON_PASS_PERSONAL_ACCESS_TOKEN: token,
    });
    if (result.exitCode !== 0) throw loginError(result.stderr);
    this.#loggedInAt = startedAt;
  }

  #list(signal: AbortSignal): Promise<CommandResult> {
    return this.#run(
      [
        "item",
        "list",
        `--vault-name=${this.#vaultName}`,
        "--filter-state",
        "active",
        "--show-secrets",
        "--output",
        "json",
      ],
      signal,
    );
  }

  async #run(args: string[], signal: AbortSignal, env?: Record<string, string>) {
    const aborted = () => new SourceError("timeout", "pass-cli was interrupted");
    if (signal.aborted) throw aborted();
    let result: CommandResult;
    try {
      result = await this.#runner.run(args, { signal, env });
    } catch {
      if (signal.aborted) throw aborted();
      throw new SourceError("unavailable", "pass-cli could not be started");
    }
    if (signal.aborted) throw aborted();
    return result;
  }
}
