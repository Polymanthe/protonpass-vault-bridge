import { expect, test } from "bun:test";
import { BunCommandRunner } from "../src/adapters/bun-command-runner.ts";

const sh = new BunCommandRunner("/bin/sh", { BASE: "base" });
const signal = new AbortController().signal;

test("captures output, exit code and the exact environment", async () => {
  const script = 'echo "$BASE $EXTRA [$HOME]"; echo oops >&2; exit 3';
  expect(await sh.run(["-c", script], { signal, env: { EXTRA: "extra" } })).toEqual({
    exitCode: 3,
    stdout: "base extra []\n",
    stderr: "oops\n",
  });
});

test("reads an output larger than a pipe's buffer", async () => {
  const script = "i=0; while [ $i -lt 20000 ]; do echo 0123456789; i=$((i+1)); done";
  expect((await sh.run(["-c", script], { signal })).stdout).toHaveLength(220_000);
});

test("kills the process on abort", async () => {
  const startedAt = performance.now();
  const result = await sh.run(["-c", "exec sleep 5"], { signal: AbortSignal.timeout(20) });
  expect(result.exitCode).not.toBe(0);
  expect(performance.now() - startedAt).toBeLessThan(2_000);
}, 10_000);

test("rejects when the binary is missing", async () => {
  await expect(new BunCommandRunner("/missing", {}).run([], { signal })).rejects.toThrow();
});
