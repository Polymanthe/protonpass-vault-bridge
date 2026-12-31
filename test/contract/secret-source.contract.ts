import { describe, expect, test } from "bun:test";
import { SourceError, type SourceErrorKind } from "../../src/domain/errors.ts";
import type { Secret } from "../../src/domain/secret.ts";
import type { SecretSource } from "../../src/ports/secret-source.ts";
import { bridgeTestVault } from "../fakes/secrets.ts";

export interface SecretSourceHarness {
  /** A source backed by a vault that contains `bridgeTestVault`. */
  filled(): SecretSource;
  empty(): SecretSource;
  failing(kind: FailureKind): SecretSource;
  /** A source that never answers. */
  hanging(): SecretSource;
}

/** Timeouts come from the caller's signal, not from the source: they have their own tests. */
export type FailureKind = Exclude<SourceErrorKind, "timeout">;

const kinds: FailureKind[] = ["unauthorized", "unavailable", "invalid_response"];

const byPath = (secrets: readonly Secret[]) =>
  [...secrets].sort((a, b) => a.path.join("/").localeCompare(b.path.join("/")));

/** To be run against every SecretSource adapter. */
export const describeSecretSource = (name: string, harness: SecretSourceHarness) => {
  const signal = () => new AbortController().signal;

  describe(`SecretSource contract: ${name}`, () => {
    test("returns the whole vault, folders included", async () => {
      const secrets = await harness.filled().load(signal());
      expect(byPath(secrets)).toEqual(byPath(bridgeTestVault));
    });

    test("returns an empty list for an empty vault", async () => {
      expect(await harness.empty().load(signal())).toEqual([]);
    });

    test.each(kinds)("rejects with a %s SourceError", async (kind) => {
      const error = await harness
        .failing(kind)
        .load(signal())
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SourceError);
      expect((error as SourceError).kind).toBe(kind);
    });

    test("rejects with timeout when already aborted", async () => {
      const error = await harness
        .filled()
        .load(AbortSignal.abort())
        .catch((e: unknown) => e);
      expect((error as SourceError).kind).toBe("timeout");
    });

    test("rejects with timeout when aborted while loading", async () => {
      const controller = new AbortController();
      const loading = harness.hanging().load(controller.signal);
      setTimeout(() => controller.abort(), 5);
      const error = await loading.catch((e: unknown) => e);
      expect((error as SourceError).kind).toBe("timeout");
    });
  });
};
