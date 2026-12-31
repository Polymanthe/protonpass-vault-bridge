/** Dokploy's real HashiCorp client calls our server over HTTP. */
import { afterAll, describe, expect, test } from "bun:test";
import { createApp } from "../../src/app.ts";
import type { SourceErrorKind } from "../../src/domain/errors.ts";
import { InMemorySecretSource } from "../fakes/in-memory-secret-source.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";
import { bridgeTestVault, secret } from "../fakes/secrets.ts";
import { hashicorpClient } from "../vendor/dokploy/hashicorp.ts";
import { hashicorpVaultConfigSchema } from "../vendor/dokploy/schema.ts";

const TOKEN = "test-token-0123456789-0123456789";
const servers: { stop(closeActive?: boolean): unknown }[] = [];
afterAll(() => {
  for (const server of servers) server.stop(true);
});

const serve = (source: InMemorySecretSource, mount?: string) => {
  const app = createApp({ source, logger: new RecordingLogger(), token: TOKEN, mount });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
  servers.push(server);
  return hashicorpVaultConfigSchema.parse({
    providerType: "hashicorp",
    url: `http://127.0.0.1:${server.port}`,
    token: TOKEN,
    ...(mount && { mount }),
  });
};

const listSecretNames = async (config: ReturnType<typeof serve>) => {
  if (!hashicorpClient.listSecretNames) throw new Error("listSecretNames missing from the client");
  return hashicorpClient.listSecretNames(config);
};

describe("Dokploy contract", () => {
  test("the test button succeeds", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    expect(await hashicorpClient.testConnection(config)).toBeUndefined();
  });

  test("the test button fails when the token is wrong", async () => {
    const config = { ...serve(new InMemorySecretSource(bridgeTestVault)), token: "wrong" };
    await expect(hashicorpClient.testConnection(config)).rejects.toThrow("status 403");
  });

  test("the test button fails when Proton is unreachable", async () => {
    const config = serve(new InMemorySecretSource([], "unavailable"));
    await expect(hashicorpClient.testConnection(config)).rejects.toThrow("status 503");
  });

  test("resolves a deployment's references", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    const refs = ["blog:DB_PASSWORD", "blog:API_URL", "apps/n8n:DB_PASSWORD"];
    expect(await hashicorpClient.getSecrets(config, refs)).toEqual({
      "blog:DB_PASSWORD": "fake-password",
      "blog:API_URL": "https://example.test",
      "apps/n8n:DB_PASSWORD": "fake-password-2",
    });
  });

  test("accepts spaces, accents and reserved characters in names", async () => {
    const path = ["My apps", "Été 100 % #1 ? a:b+c"];
    const config = serve(new InMemorySecretSource([secret(path, { "Clé d'API": 'é\n"$' })]));
    const ref = `${path.join("/")}:Clé d'API`;
    expect(await listSecretNames(config)).toEqual([ref]);
    expect(await hashicorpClient.getSecrets(config, [ref])).toEqual({ [ref]: 'é\n"$' });
  });

  test("works with another KV Mount", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault), "proton");
    expect(await listSecretNames(config)).toHaveLength(3);
  });

  test("autocomplete lists every field", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    expect(await listSecretNames(config)).toEqual([
      "apps/n8n:DB_PASSWORD",
      "blog:DB_PASSWORD",
      "blog:API_URL",
    ]);
  });

  test("autocomplete is empty for an empty vault", async () => {
    expect(await listSecretNames(serve(new InMemorySecretSource()))).toEqual([]);
  });

  test("every name offered by autocomplete can be read", async () => {
    const config = serve(
      new InMemorySecretSource([
        ...bridgeTestVault,
        secret(["a/b"], { X: "1" }),
        secret(["app"], { "x:y": "1", OK: "2" }),
      ]),
    );
    const names = await listSecretNames(config);
    expect(Object.keys(await hashicorpClient.getSecrets(config, names)).sort()).toEqual(
      names.toSorted(),
    );
  });

  test("reports a missing field", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    await expect(hashicorpClient.getSecrets(config, ["blog:MISSING"])).rejects.toThrow(
      'field "MISSING" not found',
    );
  });

  const failures: [SourceErrorKind, number][] = [
    ["invalid_response", 502],
    ["unauthorized", 503],
    ["timeout", 504],
  ];
  test.each(failures)("a deployment fails when the source reports %s", async (kind, status) => {
    const config = serve(new InMemorySecretSource([], kind));
    await expect(hashicorpClient.getSecrets(config, ["blog:DB_PASSWORD"])).rejects.toThrow(
      `status ${status}`,
    );
  });
});
