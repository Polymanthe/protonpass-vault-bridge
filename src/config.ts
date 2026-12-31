import { z } from "zod";

/** Reads a file as text. Throws if it cannot. */
export type ReadFile = (path: string) => string;

type Env = Record<string, string | undefined>;

const schema = z.object({
  BRIDGE_TOKEN: z
    .string()
    .min(32, "must be at least 32 characters long")
    .refine(
      (token) => new Set(token).size >= 10,
      "is too predictable: generate it with `openssl rand -hex 32`",
    ),
  PROTON_PASS_PERSONAL_ACCESS_TOKEN: z
    .string()
    .regex(/^pst_[^\s:]+::[^\s:]+$/, "must look like pst_…::…"),
  PROTON_VAULT_NAME: z.string().min(1).default("Dokploy"),
  KV_MOUNT: z
    .string()
    .regex(/^[\w-]+$/, "may only contain letters, digits, _ and -")
    .default("secret"),
  CACHE_TTL_SECONDS: z.coerce.number().min(0).max(3600).default(30),
  PORT: z.coerce.number().int().min(0).max(65535).default(8200),
});

/** Settings that can also come from the file named by `<NAME>_FILE`. */
const SECRETS = ["BRIDGE_TOKEN", "PROTON_PASS_PERSONAL_ACCESS_TOKEN"] as const;

export interface Config {
  bridgeToken: string;
  /** Read again on every call when it comes from a file, so that it can be renewed in place. */
  readProtonToken: () => string;
  vaultName: string;
  kvMount: string;
  cacheTtlSeconds: number;
  port: number;
}

/** Throws an error that names the invalid variables, never their value. */
export const loadConfig = (env: Env, readFile: ReadFile): Config => {
  // An empty variable, as Compose passes for an unset one, counts as missing.
  const settings = Object.fromEntries(Object.entries(env).filter(([, value]) => value));
  const problems: string[] = [];
  const unresolved = new Set<string>();

  for (const name of SECRETS) {
    const path = settings[`${name}_FILE`];
    if (path === undefined) continue;
    if (settings[name] !== undefined) {
      problems.push(`${name} and ${name}_FILE are both set`);
      continue;
    }
    try {
      settings[name] = readFile(path).trim();
    } catch {
      problems.push(`${name}_FILE cannot be read`);
      unresolved.add(name);
    }
  }

  const result = schema.safeParse(settings);
  for (const issue of result.error?.issues ?? []) {
    const name = String(issue.path[0]);
    if (unresolved.has(name)) continue;
    problems.push(`${name} ${settings[name] === undefined ? "is required" : issue.message}`);
  }
  if (!result.success || problems.length > 0) {
    throw new Error(`Invalid configuration: ${problems.join("; ")}`);
  }

  const tokenPath = settings.PROTON_PASS_PERSONAL_ACCESS_TOKEN_FILE;
  return {
    bridgeToken: result.data.BRIDGE_TOKEN,
    readProtonToken: () =>
      tokenPath === undefined
        ? result.data.PROTON_PASS_PERSONAL_ACCESS_TOKEN
        : readFile(tokenPath).trim(),
    vaultName: result.data.PROTON_VAULT_NAME,
    kvMount: result.data.KV_MOUNT,
    cacheTtlSeconds: result.data.CACHE_TTL_SECONDS,
    port: result.data.PORT,
  };
};
