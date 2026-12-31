export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Technical boundary of the pass-cli adapter: the only part the tests replace. */
export interface CommandRunner {
  /** Runs pass-cli. `env` is added to the runner's own environment. */
  run(
    args: readonly string[],
    options: { signal: AbortSignal; env?: Record<string, string> },
  ): Promise<CommandResult>;
}
