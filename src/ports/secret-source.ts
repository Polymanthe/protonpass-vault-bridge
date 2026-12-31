import type { Secret } from "../domain/secret.ts";

export interface SecretSource {
  /** Tout le coffre, déjà déchiffré. Rejette avec une SourceError. */
  load(signal: AbortSignal): Promise<readonly Secret[]>;
}
