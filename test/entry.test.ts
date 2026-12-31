/** Starts the real server as a process, with a stand-in pass-cli script. */
import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashicorpClient } from "./vendor/dokploy/hashicorp.ts";

const BRIDGE_TOKEN = "test-token-0123456789-0123456789";
const PROTON_TOKEN = "pst_abc::key";
const root = join(import.meta.dir, "..");
const bin = await mkdtemp(join(tmpdir(), "fake-pass-cli-"));
afterAll(() => rm(bin, { recursive: true }));

await Bun.write(
  join(bin, "pass-cli"),
  `#!/bin/sh
case "$1" in
  login) [ "$PROTON_PASS_PERSONAL_ACCESS_TOKEN" = "${PROTON_TOKEN}" ] ;;
  item) [ "$3" = "--vault-name=Test" ] && cat "${root}/test/fixtures/item-list.json" ;;
esac
`,
);
await Bun.$`chmod +x ${join(bin, "pass-cli")}`.quiet();

const start = (env: Record<string, string>) =>
  Bun.spawn([process.execPath, join(root, "src/entry.bun.ts")], {
    env: { PATH: `${bin}:/usr/bin:/bin`, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });

test("serves the vault, logs no secret and stops on SIGTERM", async () => {
  const server = start({
    BRIDGE_TOKEN,
    PROTON_PASS_PERSONAL_ACCESS_TOKEN: PROTON_TOKEN,
    PROTON_VAULT_NAME: "Test",
    PORT: "0",
  });
  const reader = server.stdout.getReader();
  let logs = "";
  while (!logs.includes("vault_loaded")) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`The server stopped: ${logs}`);
    logs += new TextDecoder().decode(value);
  }
  const { port } = JSON.parse(logs.split("\n")[0] ?? "");

  const config = {
    providerType: "hashicorp" as const,
    url: `http://127.0.0.1:${port}`,
    token: BRIDGE_TOKEN,
    mount: "secret",
  };
  await hashicorpClient.testConnection(config);
  expect(await hashicorpClient.getSecrets(config, ["apps/n8n:DB_PASSWORD"])).toEqual({
    "apps/n8n:DB_PASSWORD": "fake-password-2",
  });

  server.kill("SIGTERM");
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    logs += new TextDecoder().decode(chunk.value);
  }
  expect(await server.exited).toBe(0);
  expect(logs).toContain('"items":2');
  expect(logs).toContain("/v1/secret/data/apps/n8n");
  expect(logs).not.toMatch(/fake-password|pst_abc|test-token/);
}, 15_000);

test("refuses to start with an invalid configuration", async () => {
  const server = start({ BRIDGE_TOKEN: "too-short" });
  expect(await server.exited).toBe(1);
  const logs = await server.stdout.text();
  expect(logs).toContain("PROTON_PASS_PERSONAL_ACCESS_TOKEN is required");
  expect(logs).not.toContain("too-short");
}, 15_000);
