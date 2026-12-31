import { z } from "zod";

const schema = z.object({
  BRIDGE_TOKEN: z.string().min(32, "must be at least 32 characters long"),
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

export type Config = z.infer<typeof schema>;

/** Throws an error that names the invalid variables, never their value. */
export const loadConfig = (env: Record<string, string | undefined>): Config => {
  // An empty variable, as Compose passes for an unset one, counts as missing.
  const defined = Object.fromEntries(Object.entries(env).filter(([, value]) => value));
  const result = schema.safeParse(defined);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = String(issue.path[0]);
    return `${name} ${defined[name] === undefined ? "is required" : issue.message}`;
  });
  throw new Error(`Invalid configuration: ${problems.join("; ")}`);
};
