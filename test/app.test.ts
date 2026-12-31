import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app.ts";
import type { SourceErrorKind } from "../src/domain/errors.ts";
import { InMemorySecretSource } from "./fakes/in-memory-secret-source.ts";
import { RecordingLogger } from "./fakes/recording-logger.ts";
import { bridgeTestVault, secret } from "./fakes/secrets.ts";

const TOKEN = "token-de-test-0123456789-0123456789";

const setup = (source = new InMemorySecretSource(bridgeTestVault)) => {
  const logger = new RecordingLogger();
  const app = createApp({ source, logger, token: TOKEN });
  const get = (path: string, token: string | null = TOKEN, method = "GET") =>
    app.request(path, { method, headers: token === null ? {} : { "X-Vault-Token": token } });
  return { app, logger, source, get };
};

describe("accès", () => {
  test.each([null, "", "mauvais", `${TOKEN}x`])(
    "refuse le token %j sans lire le coffre",
    async (token) => {
      const { get, source } = setup();
      for (const path of [
        "/v1/auth/token/lookup-self",
        "/v1/secret/data/blog",
        "/v1/secret/metadata?list=true",
        "/v1/inconnu",
      ]) {
        expect((await get(path, token)).status).toBe(403);
      }
      expect(source.loads).toBe(0);
    },
  );

  test.each(["POST", "PUT", "PATCH", "DELETE"])("refuse %s", async (method) => {
    expect((await setup().get("/v1/secret/data/blog", TOKEN, method)).status).toBe(405);
  });

  test("refuse de démarrer avec un token court ou un mount invalide", () => {
    const deps = { source: new InMemorySecretSource(), logger: new RecordingLogger() };
    expect(() => createApp({ ...deps, token: "" })).toThrow();
    expect(() => createApp({ ...deps, token: TOKEN, mount: "a/b" })).toThrow();
  });
});

describe("routes", () => {
  test("/healthz répond sans token et sans lire le coffre", async () => {
    const { get, source } = setup(new InMemorySecretSource([], "unavailable"));
    expect((await get("/healthz", null)).status).toBe(200);
    expect(source.loads).toBe(0);
  });

  test("lit un secret au format KV v2, sans mise en cache", async () => {
    const res = await setup().get("/v1/secret/data/apps/n8n");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ data: { data: { DB_PASSWORD: "faux-mdp-2" } } });
  });

  test("liste la racine et un dossier, avec ou sans / final", async () => {
    const { get } = setup();
    for (const path of ["/v1/secret/metadata?list=true", "/v1/secret/metadata/?list=true"]) {
      expect(await (await get(path)).json()).toEqual({ data: { keys: ["apps/", "blog"] } });
    }
    for (const path of [
      "/v1/secret/metadata/apps?list=true",
      "/v1/secret/metadata/apps/?list=true",
    ]) {
      expect(await (await get(path)).json()).toEqual({ data: { keys: ["n8n"] } });
    }
  });

  test.each([
    ["/v1/secret/data/inconnu", 404],
    ["/v1/secret/data/apps", 404],
    ["/v1/secret/data/apps%2Fn8n", 404],
    ["/v1/secret/metadata/inconnu?list=true", 404],
    ["/v1/autre/data/blog", 404],
    ["/v1/secret/data/%E0%A4%A", 400],
    ["/v1/secret/metadata/apps", 400],
  ])("%s → %i", async (path, status) => {
    expect((await setup().get(path)).status).toBe(status);
  });

  test("un doublon donne 409", async () => {
    const { get } = setup(new InMemorySecretSource([secret(["a"]), secret(["a"])]));
    expect((await get("/v1/secret/data/a")).status).toBe(409);
  });
});

describe("pannes de la source", () => {
  const cases: [SourceErrorKind, number][] = [
    ["invalid_response", 502],
    ["unauthorized", 503],
    ["unavailable", 503],
    ["timeout", 504],
  ];

  test.each(cases)("%s → %i sur toutes les routes", async (kind, status) => {
    const { get } = setup(new InMemorySecretSource([], kind));
    for (const path of [
      "/v1/auth/token/lookup-self",
      "/v1/secret/data/blog",
      "/v1/secret/metadata?list=true",
    ]) {
      expect((await get(path)).status).toBe(status);
    }
  });
});

describe("logs", () => {
  test("ne contiennent ni valeur ni token, même en cas d'erreur imprévue", async () => {
    const { get, logger, source } = setup(
      new InMemorySecretSource([
        ...bridgeTestVault,
        secret(["dup"], { A: "faux-mdp" }),
        secret(["dup"], { A: "faux-mdp-2" }),
        secret(["a/b"], { A: "faux-mdp" }),
        secret(["champ"], { "a:b": "faux-mdp" }),
      ]),
    );
    await get("/v1/secret/data/blog");
    await get("/v1/secret/data/dup");
    await get("/v1/secret/data/blog", "mauvais-token");
    source.load = async () => {
      throw new Error("sortie brute : faux-mdp");
    };
    const res = await get("/v1/secret/data/blog");
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("faux-mdp");

    const logs = JSON.stringify(logger.entries);
    expect(logger.events("info")).toHaveLength(4);
    expect(logger.events("warn")).toHaveLength(3);
    expect(logger.events("error")).toEqual(["unexpected_error"]);
    for (const forbidden of ["faux-mdp", TOKEN, "mauvais-token"]) {
      expect(logs).not.toContain(forbidden);
    }
  });
});
