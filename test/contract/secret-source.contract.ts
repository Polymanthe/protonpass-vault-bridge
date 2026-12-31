import { describe, expect, test } from "bun:test";
import { SourceError, type SourceErrorKind } from "../../src/domain/errors.ts";
import type { Secret } from "../../src/domain/secret.ts";
import type { SecretSource } from "../../src/ports/secret-source.ts";
import { bridgeTestVault } from "../fakes/secrets.ts";

export interface SecretSourceHarness {
  /** Source branchée sur un coffre qui contient `bridgeTestVault`. */
  filled(): SecretSource;
  empty(): SecretSource;
  failing(kind: SourceErrorKind): SecretSource;
}

const kinds: SourceErrorKind[] = ["unauthorized", "unavailable", "timeout", "invalid_response"];

const byPath = (secrets: readonly Secret[]) =>
  [...secrets].sort((a, b) => a.path.join("/").localeCompare(b.path.join("/")));

/** À jouer contre chaque adaptateur de SecretSource. */
export const describeSecretSource = (name: string, harness: SecretSourceHarness) => {
  const signal = () => new AbortController().signal;

  describe(`contrat SecretSource : ${name}`, () => {
    test("renvoie tout le coffre, dossiers compris", async () => {
      const secrets = await harness.filled().load(signal());
      expect(byPath(secrets)).toEqual(byPath(bridgeTestVault));
    });

    test("renvoie une liste vide pour un coffre vide", async () => {
      expect(await harness.empty().load(signal())).toEqual([]);
    });

    test.each(kinds)("rejette avec une SourceError « %s »", async (kind) => {
      const error = await harness
        .failing(kind)
        .load(signal())
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SourceError);
      expect((error as SourceError).kind).toBe(kind);
    });

    test("rejette en « timeout » si le chargement est annulé", async () => {
      const error = await harness
        .filled()
        .load(AbortSignal.abort())
        .catch((e: unknown) => e);
      expect((error as SourceError).kind).toBe("timeout");
    });
  });
};
