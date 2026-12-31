import type { Secret } from "../../src/domain/secret.ts";

export const secret = (path: string[], fields: Record<string, string> = {}): Secret => ({
  path,
  fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
});

/** Le même coffre que test/fixtures/item-list.json. */
export const bridgeTestVault: Secret[] = [
  secret(["blog"], { DB_PASSWORD: "faux-mdp", API_URL: "https://exemple.test" }),
  secret(["apps", "n8n"], { DB_PASSWORD: "faux-mdp-2" }),
];
