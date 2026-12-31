import type { CommandResult, CommandRunner } from "../../src/adapters/command-runner.ts";

export const VALID_TOKEN = "pst_valid::key";

const ok = (stdout: string): CommandResult => ({ exitCode: 0, stdout, stderr: "" });
const fail = (stderr: string): CommandResult => ({ exitCode: 1, stdout: "", stderr });

/** Recorded from pass-cli 2.8.2. */
const LOGIN_REFUSED = `Error: Error in personal access token login flow

Caused by:
    0: Error creating personal access token session
    1: This personal access token is invalid, expired or has been deleted.
`;
const LOGIN_OFFLINE = `Error: Error in personal access token login flow

Caused by:
    0: Error creating personal access token session
    1: Error requesting personal access token session
    2: failed to connect to host: failed to connect to host: failing to connect to proxy
    3: failing to connect to proxy
`;

/** Behaves like pass-cli 2.8.2, as recorded in docs/plan.md, including its dead session trap. */
export class FakePassCli implements CommandRunner {
  readonly commands: string[] = [];
  readonly calls: { args: readonly string[]; env?: Record<string, string> }[] = [];
  readonly #items: string;
  #localSession = false;
  #serverSession = false;
  #token = VALID_TOKEN;

  tokenRevoked = false;
  offline = false;
  hanging = false;
  crash = false;
  /** Makes `item list` fail whatever the session. */
  listError: string | undefined;

  constructor(items = '{"items":[],"folders":[]}') {
    this.#items = items;
  }

  /** What happens after 2 h, or when the token is replaced: the local session stays. */
  expireSession() {
    this.#serverSession = false;
  }

  /** `pat renew`: the old token and its sessions stop working at once. */
  replaceToken(token: string) {
    this.#token = token;
    this.#serverSession = false;
  }

  async run(
    args: readonly string[],
    { signal, env }: { signal: AbortSignal; env?: Record<string, string> },
  ): Promise<CommandResult> {
    const command = args[0] === "item" ? "item list" : args.join(" ");
    this.commands.push(command);
    this.calls.push({ args, env });
    if (this.crash) throw new Error("ENOENT: pass-cli");
    if (this.hanging) {
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      return { exitCode: 137, stdout: "", stderr: "" };
    }

    switch (command) {
      case "logout --force":
        this.#localSession = false;
        this.#serverSession = false;
        return ok("Successfully performed force logout\n");
      case "login":
        if (this.#localSession) return fail("Error: Already authenticated\n");
        if (this.offline) return fail(LOGIN_OFFLINE);
        if (this.tokenRevoked || env?.PROTON_PASS_PERSONAL_ACCESS_TOKEN !== this.#token) {
          return fail(LOGIN_REFUSED);
        }
        this.#localSession = true;
        this.#serverSession = true;
        return ok("Successfully logged in as personal access token: test\n");
      case "item list":
        if (!this.#localSession) {
          return fail("Error: This operation requires an authenticated client\n");
        }
        if (!this.#serverSession) {
          return fail("Error: Error listing vaults\n\nCaused by:\n    3: non-existent session\n");
        }
        if (this.listError) return fail(this.listError);
        return ok(this.#items);
      default:
        return fail(`error: unrecognized subcommand '${command}'\n`);
    }
  }
}
