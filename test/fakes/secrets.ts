import type { Secret } from "../../src/domain/secret.ts";

export const secret = (path: string[], fields: Record<string, string> = {}): Secret => ({
  path,
  fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
});

/** The same vault as test/fixtures/item-list.json. */
export const bridgeTestVault: Secret[] = [
  secret(["blog"], { DB_PASSWORD: "fake-password", API_URL: "https://example.test" }),
  secret(["apps", "n8n"], { DB_PASSWORD: "fake-password-2" }),
];
