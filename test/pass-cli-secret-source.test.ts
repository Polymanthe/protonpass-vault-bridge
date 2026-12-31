import { describe, expect, test } from "bun:test";
import { CachedSecretSource } from "../src/adapters/cached-secret-source.ts";
import { PassCliSecretSource } from "../src/adapters/pass-cli-secret-source.ts";
import type { SourceError } from "../src/domain/errors.ts";
import { describeSecretSource, type FailureKind } from "./contract/secret-source.contract.ts";
import { FakePassCli, VALID_TOKEN } from "./fakes/fake-pass-cli.ts";

const recorded = await Bun.file(`${import.meta.dir}/fixtures/item-list.json`).text();
const signal = new AbortController().signal;
const LOGIN = ["logout --force", "login"];

const setup = (cli = new FakePassCli(recorded), readToken = () => VALID_TOKEN) => {
  let time = 0;
  const source = new PassCliSecretSource({
    runner: cli,
    vaultName: "Dokploy",
    readToken,
    now: () => time,
  });
  const failure = () =>
    source.load(signal).then(
      () => undefined,
      (error: unknown) => error as SourceError,
    );
  return { cli, source, failure, wait: (ms: number) => (time += ms) };
};

const failing = (kind: FailureKind) => {
  const cli = new FakePassCli(kind === "invalid_response" ? "not json" : recorded);
  cli.tokenRevoked = kind === "unauthorized";
  cli.offline = kind === "unavailable";
  return cli;
};

const harness = {
  filled: () => setup().source,
  empty: () => setup(new FakePassCli()).source,
  failing: (kind: FailureKind) => setup(failing(kind)).source,
  hanging: () => setup(Object.assign(new FakePassCli(), { hanging: true })).source,
};

describeSecretSource("PassCliSecretSource", harness);

const cached = (source: PassCliSecretSource) => new CachedSecretSource({ source, ttlMs: 1_000 });
describeSecretSource("CachedSecretSource over PassCliSecretSource", {
  filled: () => cached(harness.filled()),
  empty: () => cached(harness.empty()),
  failing: (kind) => cached(harness.failing(kind)),
  hanging: () => cached(harness.hanging()),
});

describe("session", () => {
  test("logs in once, then reuses the session", async () => {
    const { cli, source } = setup();
    await source.load(signal);
    await source.load(signal);
    expect(cli.commands).toEqual([...LOGIN, "item list", "item list"]);
  });

  test("logs in again before Proton ends the session", async () => {
    const { cli, source, wait } = setup();
    await source.load(signal);
    wait(100 * 60_000);
    await source.load(signal);
    expect(cli.commands).toEqual([...LOGIN, "item list", ...LOGIN, "item list"]);
  });

  test("recovers from a session that died early", async () => {
    const { cli, source } = setup();
    await source.load(signal);
    cli.expireSession();
    expect(await source.load(signal)).toHaveLength(2);
    expect(cli.commands.slice(3)).toEqual(["item list", ...LOGIN, "item list"]);
  });

  test("retries only once", async () => {
    const { cli, source, failure } = setup();
    await source.load(signal);
    cli.listError = "Error: Error listing items\n";
    expect((await failure())?.kind).toBe("unavailable");
    expect(cli.commands.slice(3)).toEqual(["item list", ...LOGIN, "item list"]);
  });

  test("does not retry right after logging in", async () => {
    const { cli, failure } = setup();
    cli.listError = "Error: Error listing items\n";
    await failure();
    expect(cli.commands).toEqual([...LOGIN, "item list"]);
  });

  test("recovers once Proton is back", async () => {
    const { cli, source, failure } = setup();
    cli.offline = true;
    expect((await failure())?.kind).toBe("unavailable");
    cli.offline = false;
    expect(await source.load(signal)).toHaveLength(2);
  });

  test("starts from a clean session after an interrupted login", async () => {
    const { cli, source } = setup();
    cli.hanging = true;
    await source.load(AbortSignal.timeout(5)).catch(() => {});
    cli.hanging = false;
    expect(await source.load(signal)).toHaveLength(2);
  });
});

describe("token", () => {
  test("a token renewed in place is picked up when the old session dies", async () => {
    let token = VALID_TOKEN;
    const { cli, source } = setup(undefined, () => token);
    await source.load(signal);
    token = "pst_renewed::key";
    cli.replaceToken(token);
    expect(await source.load(signal)).toHaveLength(2);
  });

  test("reports a token that cannot be read, without calling pass-cli", async () => {
    const { cli, failure } = setup(undefined, () => {
      throw new Error("ENOENT: /run/secrets/proton-token");
    });
    expect((await failure())?.kind).toBe("unauthorized");
    expect(cli.commands).toEqual([]);
  });
});

describe("failures", () => {
  test.each([
    [
      "Error: Error finding vault\n\nCaused by:\n    Could not find vault Dokploy\n",
      "Vault not found",
    ],
    ["Error: --show-secrets is not allowed with an agent session\n", "Agent tokens"],
  ])("explains a permanent error without retrying", async (stderr, message) => {
    const { cli, source, failure } = setup();
    await source.load(signal);
    cli.listError = stderr;
    const error = await failure();
    expect(error?.kind).toBe("unauthorized");
    expect(error?.message).toContain(message);
    expect(cli.commands.slice(3)).toEqual(["item list"]);
  });

  test("reports a missing binary", async () => {
    const { cli, failure } = setup();
    cli.crash = true;
    expect((await failure())?.message).toBe("pass-cli could not be started");
  });
});

describe("secrecy", () => {
  test("passes the token to login only, and never as an argument", async () => {
    const { cli, source } = setup();
    await source.load(signal);
    expect(JSON.stringify(cli.calls.map(({ args }) => args))).not.toContain(VALID_TOKEN);
    expect(cli.calls.filter(({ env }) => env).map(({ args }) => args)).toEqual([["login"]]);
  });

  test("never copies pass-cli's output into an error", async () => {
    const { cli, failure } = setup(new FakePassCli('{"items":[{"secret":"fake-password"}]}'));
    expect((await failure())?.message).not.toContain("fake-password");
    cli.listError = "Error: fake-password\n";
    expect((await failure())?.message).not.toContain("fake-password");
  });
});
