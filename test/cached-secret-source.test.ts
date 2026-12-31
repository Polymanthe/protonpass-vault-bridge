import { describe, expect, test } from "bun:test";
import { CachedSecretSource } from "../src/adapters/cached-secret-source.ts";
import { InMemorySecretSource } from "./fakes/in-memory-secret-source.ts";
import { bridgeTestVault } from "./fakes/secrets.ts";

const signal = new AbortController().signal;

const setup = (options: { ttlMs?: number; loadTimeoutMs?: number } = {}) => {
  let time = 0;
  const inner = new InMemorySecretSource(bridgeTestVault);
  const source = new CachedSecretSource({
    source: inner,
    ttlMs: 30_000,
    now: () => time,
    ...options,
  });
  return { inner, source, wait: (ms: number) => (time += ms) };
};

describe("cache", () => {
  test("serves from memory until the TTL ends", async () => {
    const { inner, source, wait } = setup();
    const first = await source.load(signal);
    wait(29_999);
    expect(await source.load(signal)).toBe(first);
    expect(inner.loads).toBe(1);
    wait(1);
    await source.load(signal);
    expect(inner.loads).toBe(2);
  });

  test("a TTL of 0 always reads again", async () => {
    const { inner, source } = setup({ ttlMs: 0 });
    await source.load(signal);
    await source.load(signal);
    expect(inner.loads).toBe(2);
  });

  test("shares a single load between parallel requests", async () => {
    const { inner, source } = setup();
    await Promise.all(Array.from({ length: 50 }, () => source.load(signal)));
    expect(inner.loads).toBe(1);
  });

  test("never serves stale secrets when the source fails", async () => {
    const { inner, source, wait } = setup();
    await source.load(signal);
    wait(30_000);
    inner.failure = "unavailable";
    await expect(source.load(signal)).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("retry delay", () => {
  const failing = () => {
    const context = setup();
    context.inner.failure = "unauthorized";
    const fail = () =>
      expect(context.source.load(signal)).rejects.toMatchObject({ kind: "unauthorized" });
    return { ...context, fail };
  };

  test("a client that insists does not reach the source", async () => {
    const { inner, fail } = failing();
    for (let i = 0; i < 50; i++) await fail();
    expect(inner.loads).toBe(1);
  });

  test("doubles up to a minute", async () => {
    const { inner, fail, wait } = failing();
    await fail();
    for (const [index, seconds] of [5, 10, 20, 40, 60, 60].entries()) {
      wait(seconds * 1_000 - 1);
      await fail();
      expect(inner.loads).toBe(index + 1);
      wait(1);
      await fail();
      expect(inner.loads).toBe(index + 2);
    }
  });

  test("starts over after a success", async () => {
    const { inner, source, fail, wait } = failing();
    await fail();
    wait(5_000);
    await fail();
    wait(10_000);
    inner.failure = undefined;
    expect(await source.load(signal)).toHaveLength(2);
    wait(30_000);
    inner.failure = "unauthorized";
    await fail();
    wait(5_000);
    inner.failure = undefined;
    expect(await source.load(signal)).toHaveLength(2);
  });
});

describe("deadlines", () => {
  test("a caller that gives up does not cancel the load for the others", async () => {
    let finish = () => {};
    const inner = {
      load: () =>
        new Promise<typeof bridgeTestVault>((resolve) => {
          finish = () => resolve(bridgeTestVault);
        }),
    };
    const source = new CachedSecretSource({ source: inner, ttlMs: 1_000 });
    const patient = source.load(signal);
    await expect(source.load(AbortSignal.timeout(5))).rejects.toMatchObject({ kind: "timeout" });
    finish();
    expect(await patient).toBe(bridgeTestVault);
  });

  test("a source that never answers is aborted, and the next load starts afresh", async () => {
    const { inner, source, wait } = setup({ loadTimeoutMs: 5 });
    inner.hanging = true;
    await expect(source.load(signal)).rejects.toMatchObject({ kind: "timeout" });
    inner.hanging = false;
    wait(5_000);
    expect(await source.load(signal)).toHaveLength(2);
  });
});
