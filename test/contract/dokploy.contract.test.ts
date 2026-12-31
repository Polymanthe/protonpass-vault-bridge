/** Le vrai client HashiCorp de Dokploy appelle notre serveur, en HTTP. */
import { afterAll, describe, expect, test } from "bun:test";
import { createApp } from "../../src/app.ts";
import type { SourceErrorKind } from "../../src/domain/errors.ts";
import { InMemorySecretSource } from "../fakes/in-memory-secret-source.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";
import { bridgeTestVault, secret } from "../fakes/secrets.ts";
import { hashicorpClient } from "../vendor/dokploy/hashicorp.ts";
import { hashicorpVaultConfigSchema } from "../vendor/dokploy/schema.ts";

const TOKEN = "token-de-test-0123456789-0123456789";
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
  if (!hashicorpClient.listSecretNames) throw new Error("listSecretNames absent du client");
  return hashicorpClient.listSecretNames(config);
};

describe("contrat Dokploy", () => {
  test("le bouton de test réussit", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    expect(await hashicorpClient.testConnection(config)).toBeUndefined();
  });

  test("le bouton de test échoue si le token est faux", async () => {
    const config = { ...serve(new InMemorySecretSource(bridgeTestVault)), token: "faux" };
    await expect(hashicorpClient.testConnection(config)).rejects.toThrow("status 403");
  });

  test("le bouton de test échoue si Proton est inaccessible", async () => {
    const config = serve(new InMemorySecretSource([], "unavailable"));
    await expect(hashicorpClient.testConnection(config)).rejects.toThrow("status 503");
  });

  test("résout les références d'un déploiement", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    const refs = ["blog:DB_PASSWORD", "blog:API_URL", "apps/n8n:DB_PASSWORD"];
    expect(await hashicorpClient.getSecrets(config, refs)).toEqual({
      "blog:DB_PASSWORD": "faux-mdp",
      "blog:API_URL": "https://exemple.test",
      "apps/n8n:DB_PASSWORD": "faux-mdp-2",
    });
  });

  test("accepte espaces, accents et caractères réservés dans les noms", async () => {
    const path = ["Mes applis", "Été 100 % #1 ? a:b+c"];
    const config = serve(new InMemorySecretSource([secret(path, { "Clé API": 'é\n"$' })]));
    const ref = `${path.join("/")}:Clé API`;
    expect(await listSecretNames(config)).toEqual([ref]);
    expect(await hashicorpClient.getSecrets(config, [ref])).toEqual({ [ref]: 'é\n"$' });
  });

  test("fonctionne avec un autre KV Mount", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault), "proton");
    expect(await listSecretNames(config)).toHaveLength(3);
  });

  test("l'autocomplétion liste tous les champs", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    expect(await listSecretNames(config)).toEqual([
      "apps/n8n:DB_PASSWORD",
      "blog:DB_PASSWORD",
      "blog:API_URL",
    ]);
  });

  test("l'autocomplétion d'un coffre vide est vide", async () => {
    expect(await listSecretNames(serve(new InMemorySecretSource()))).toEqual([]);
  });

  test("tout nom proposé par l'autocomplétion est lisible", async () => {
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

  test("signale un champ absent", async () => {
    const config = serve(new InMemorySecretSource(bridgeTestVault));
    await expect(hashicorpClient.getSecrets(config, ["blog:ABSENT"])).rejects.toThrow(
      'field "ABSENT" not found',
    );
  });

  const failures: [SourceErrorKind, number][] = [
    ["invalid_response", 502],
    ["unauthorized", 503],
    ["timeout", 504],
  ];
  test.each(failures)("un déploiement échoue si la source est en « %s »", async (kind, status) => {
    const config = serve(new InMemorySecretSource([], kind));
    await expect(hashicorpClient.getSecrets(config, ["blog:DB_PASSWORD"])).rejects.toThrow(
      `status ${status}`,
    );
  });
});
