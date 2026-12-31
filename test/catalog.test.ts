import { describe, expect, test } from "bun:test";
import { Catalog } from "../src/domain/catalog.ts";
import { bridgeTestVault, secret } from "./fakes/secrets.ts";

describe("reading", () => {
  test("finds an item at the root and in a folder", () => {
    const catalog = new Catalog(bridgeTestVault);
    expect(catalog.read(["blog"])).toEqual({
      status: "found",
      data: { DB_PASSWORD: "fake-password", API_URL: "https://example.test" },
    });
    expect(catalog.read(["apps", "n8n"])).toEqual({
      status: "found",
      data: { DB_PASSWORD: "fake-password-2" },
    });
  });

  test("is case-sensitive for paths and fields", () => {
    const catalog = new Catalog([secret(["App"], { Key: "1", KEY: "2" })]);
    expect(catalog.read(["app"]).status).toBe("not_found");
    expect(catalog.read(["App"])).toEqual({ status: "found", data: { Key: "1", KEY: "2" } });
    expect(catalog.issues).toEqual([]);
  });

  test("a folder is not a secret", () => {
    expect(new Catalog(bridgeTestVault).read(["apps"]).status).toBe("not_found");
  });
});

describe("duplicates", () => {
  test("two items at the same path conflict, never first match wins", () => {
    const catalog = new Catalog([secret(["app"], { A: "1" }), secret(["app"], { A: "2" })]);
    expect(catalog.read(["app"])).toEqual({ status: "conflict" });
    expect(catalog.issues).toEqual([{ kind: "duplicate_path", path: "app" }]);
  });

  test("the same title in two folders is not a duplicate", () => {
    const catalog = new Catalog([secret(["a", "app"]), secret(["b", "app"])]);
    expect(catalog.issues).toEqual([]);
  });

  test("two fields with the same name conflict", () => {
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

describe("names that cannot be referenced", () => {
  test.each([[["a/b"]], [["a}"]], [["a/b", "app"]], [[".."]], [["."]], [[""]], [[]]])(
    "skips path %j",
    (path) => {
      const catalog = new Catalog([secret(path, { A: "1" })]);
      expect(catalog.list([])).toEqual([]);
      expect(catalog.issues).toEqual([{ kind: "unaddressable_path", path: path.join("/") }]);
    },
  );

  test.each(["a:b", "a}", ""])("skips field %j but keeps the others", (field) => {
    const catalog = new Catalog([secret(["app"], { [field]: "1", OK: "2" })]);
    expect(catalog.read(["app"])).toEqual({ status: "found", data: { OK: "2" } });
    expect(catalog.issues).toEqual([{ kind: "unaddressable_field", path: "app", field }]);
  });
});

describe("listing", () => {
  test("tells folders from items, sorted and without repeats", () => {
    const catalog = new Catalog([
      secret(["blog"]),
      secret(["apps", "n8n"]),
      secret(["apps", "web"]),
      secret(["apps"]),
    ]);
    expect(catalog.list([])).toEqual(["apps", "apps/", "blog"]);
    expect(catalog.list(["apps"])).toEqual(["n8n", "web"]);
    expect(catalog.list(["unknown"])).toEqual([]);
  });
});
