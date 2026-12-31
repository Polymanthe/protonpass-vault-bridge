import type { Secret } from "./secret.ts";

/** Élément ou champ écarté. Ne porte que des noms, jamais de valeur. */
export type CatalogIssue =
  | { kind: "unaddressable_path"; path: string }
  | { kind: "unaddressable_field"; path: string; field: string }
  | { kind: "duplicate_path"; path: string }
  | { kind: "duplicate_field"; path: string; field: string };

export type ReadResult =
  | { status: "found"; data: Record<string, string> }
  | { status: "not_found" }
  | { status: "conflict" };

type Entry = { path: readonly string[]; result: ReadResult };

/** "." et ".." disparaîtraient de l'URL ; "}" ferme la référence `${{vault.…}}` de Dokploy. */
const isAddressableSegment = (segment: string) =>
  segment !== "" && segment !== "." && segment !== ".." && !/[/}]/.test(segment);

/** ":" sépare le chemin du champ dans une référence Dokploy. */
const isAddressableField = (name: string) => name !== "" && !/[:}]/.test(name);

/** Clé sans ambiguïté : ["a/b"] et ["a", "b"] restent distincts. */
const keyOf = (path: readonly string[]) => JSON.stringify(path);

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Index du coffre, avec les règles d'adressage et de doublons. */
export class Catalog {
  readonly issues: readonly CatalogIssue[];
  readonly #entries = new Map<string, Entry>();

  constructor(secrets: readonly Secret[]) {
    const issues: CatalogIssue[] = [];

    for (const secret of secrets) {
      const path = secret.path.join("/");
      if (secret.path.length === 0 || !secret.path.every(isAddressableSegment)) {
        issues.push({ kind: "unaddressable_path", path });
        continue;
      }

      const key = keyOf(secret.path);
      if (this.#entries.has(key)) {
        issues.push({ kind: "duplicate_path", path });
        this.#entries.set(key, { path: secret.path, result: { status: "conflict" } });
        continue;
      }

      const fields = new Map<string, string>();
      let conflict = false;
      for (const { name, value } of secret.fields) {
        if (!isAddressableField(name)) {
          issues.push({ kind: "unaddressable_field", path, field: name });
        } else if (fields.has(name)) {
          issues.push({ kind: "duplicate_field", path, field: name });
          conflict = true;
        } else {
          fields.set(name, value);
        }
      }
      this.#entries.set(key, {
        path: secret.path,
        result: conflict
          ? { status: "conflict" }
          : { status: "found", data: Object.fromEntries(fields) },
      });
    }

    this.issues = issues;
  }

  read(path: readonly string[]): ReadResult {
    return this.#entries.get(keyOf(path))?.result ?? { status: "not_found" };
  }

  /** Clés directement sous un dossier, à la manière de Vault : un dossier finit par "/". */
  list(folder: readonly string[]): string[] {
    const keys = new Set<string>();
    for (const { path } of this.#entries.values()) {
      const next = path[folder.length];
      if (next === undefined || !folder.every((segment, i) => segment === path[i])) continue;
      keys.add(path.length > folder.length + 1 ? `${next}/` : next);
    }
    return [...keys].sort(compare);
  }
}
