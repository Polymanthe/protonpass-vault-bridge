import type { Secret } from "../domain/secret.ts";

export interface SecretSource {
  /** The whole vault, already decrypted. Rejects with a SourceError. */
  load(signal: AbortSignal): Promise<readonly Secret[]>;
}
