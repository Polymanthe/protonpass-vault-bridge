import { SourceError, type SourceErrorKind } from "../../src/domain/errors.ts";
import type { Secret } from "../../src/domain/secret.ts";
import type { SecretSource } from "../../src/ports/secret-source.ts";

export class InMemorySecretSource implements SecretSource {
  loads = 0;
  secrets: readonly Secret[];
  failure: SourceErrorKind | undefined;

  constructor(secrets: readonly Secret[] = [], failure?: SourceErrorKind) {
    this.secrets = secrets;
    this.failure = failure;
  }

  async load(signal: AbortSignal): Promise<readonly Secret[]> {
    this.loads++;
    if (signal.aborted) throw new SourceError("timeout", "Chargement annulé");
    if (this.failure) throw new SourceError(this.failure, `Échec simulé : ${this.failure}`);
    return this.secrets;
  }
}
