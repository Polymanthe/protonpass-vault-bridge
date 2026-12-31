import { describe, expect, test } from "bun:test";
import { Catalog } from "../src/domain/catalog.ts";
import { bridgeTestVault, secret } from "./fakes/secrets.ts";

describe("lecture", () => {
  test("trouve un élément à la racine et dans un dossier", () => {
    const catalog = new Catalog(bridgeTestVault);
    expect(catalog.read(["blog"])).toEqual({
      status: "found",
      data: { DB_PASSWORD: "faux-mdp", API_URL: "https://exemple.test" },
    });
    expect(catalog.read(["apps", "n8n"])).toEqual({
      status: "found",
      data: { DB_PASSWORD: "faux-mdp-2" },
    });
  });

  test("respecte la casse des chemins et des champs", () => {
    const catalog = new Catalog([secret(["App"], { Key: "1", KEY: "2" })]);
    expect(catalog.read(["app"]).status).toBe("not_found");
    expect(catalog.read(["App"])).toEqual({ status: "found", data: { Key: "1", KEY: "2" } });
    expect(catalog.issues).toEqual([]);
  });

  test("un dossier n'est pas un secret", () => {
    expect(new Catalog(bridgeTestVault).read(["apps"]).status).toBe("not_found");
  });
});

describe("doublons", () => {
  test("deux éléments au même chemin : conflit, jamais le premier trouvé", () => {
    const catalog = new Catalog([secret(["app"], { A: "1" }), secret(["app"], { A: "2" })]);
    expect(catalog.read(["app"])).toEqual({ status: "conflict" });
    expect(catalog.issues).toEqual([{ kind: "duplicate_path", path: "app" }]);
  });

  test("le même titre dans deux dossiers n'est pas un doublon", () => {
    const catalog = new Catalog([secret(["a", "app"]), secret(["b", "app"])]);
    expect(catalog.issues).toEqual([]);
  });

  test("deux champs au même nom : conflit", () => {
    const catalog = new Catalog([
      {
        path: ["app"],
        fields: [
          { name: "A", value: "1" },
          { name: "A", value: "2" },
        ],
      },
    ]);
    expect(catalog.read(["app"])).toEqual({ status: "conflict" });
    expect(catalog.issues).toEqual([{ kind: "duplicate_field", path: "app", field: "A" }]);
  });
});

describe("noms impossibles à référencer", () => {
  test.each([[["a/b"]], [["a}"]], [["a/b", "app"]], [[".."]], [["."]], [[""]], [[]]])(
    "écarte le chemin %j",
    (path) => {
      const catalog = new Catalog([secret(path, { A: "1" })]);
      expect(catalog.list([])).toEqual([]);
      expect(catalog.issues).toEqual([{ kind: "unaddressable_path", path: path.join("/") }]);
    },
  );

  test.each(["a:b", "a}", ""])("écarte le champ %j mais garde les autres", (field) => {
    const catalog = new Catalog([secret(["app"], { [field]: "1", OK: "2" })]);
    expect(catalog.read(["app"])).toEqual({ status: "found", data: { OK: "2" } });
    expect(catalog.issues).toEqual([{ kind: "unaddressable_field", path: "app", field }]);
  });
});

describe("liste", () => {
  test("distingue dossiers et éléments, triés et sans répétition", () => {
    const catalog = new Catalog([
      secret(["blog"]),
      secret(["apps", "n8n"]),
      secret(["apps", "web"]),
      secret(["apps"]),
    ]);
    expect(catalog.list([])).toEqual(["apps", "apps/", "blog"]);
    expect(catalog.list(["apps"])).toEqual(["n8n", "web"]);
    expect(catalog.list(["inconnu"])).toEqual([]);
  });
});
