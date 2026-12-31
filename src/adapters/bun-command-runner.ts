import type { CommandResult, CommandRunner } from "./command-runner.ts";

export class BunCommandRunner implements CommandRunner {
  readonly #binary: string;
  readonly #env: Record<string, string>;

  /** `env` is the child's whole environment: nothing is inherited from this process. */
  constructor(binary: string, env: Record<string, string>) {
    this.#binary = binary;
    this.#env = env;
  }

  async run(
    args: readonly string[],
    { signal, env }: { signal: AbortSignal; env?: Record<string, string> },
  ): Promise<CommandResult> {
    const child = Bun.spawn([this.#binary, ...args], {
      env: { ...this.#env, ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      signal,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      child.stdout.text(),
      child.stderr.text(),
      child.exited,
    ]);
    return { exitCode, stdout, stderr };
  }
}
