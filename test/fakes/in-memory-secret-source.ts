import { SourceError, type SourceErrorKind } from "../../src/domain/errors.ts";
import type { Secret } from "../../src/domain/secret.ts";
import type { SecretSource } from "../../src/ports/secret-source.ts";

export class InMemorySecretSource implements SecretSource {
  loads = 0;
  secrets: readonly Secret[];
  failure: SourceErrorKind | undefined;
  hanging = false;

  constructor(secrets: readonly Secret[] = [], failure?: SourceErrorKind) {
    this.secrets = secrets;
    this.failure = failure;
  }

  async load(signal: AbortSignal): Promise<readonly Secret[]> {
    this.loads++;
    if (signal.aborted) throw new SourceError("timeout", "Load aborted");
    if (this.hanging) {
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      throw new SourceError("timeout", "Load aborted");
    }
    if (this.failure) throw new SourceError(this.failure, `Simulated failure: ${this.failure}`);
    return this.secrets;
  }
}
