/**
 * Excerpt of packages/server/src/db/schema/vault-provider.ts (Dokploy v0.32.2), reduced to the
 * HashiCorp provider. tsconfig.json maps "@dokploy/server/db/schema" to this file.
 */
import { z } from "zod";

export const hashicorpVaultConfigSchema = z.object({
  providerType: z.literal("hashicorp"),
  url: z.string().url(),
  token: z.string().min(1),
  namespace: z.string().optional(),
  mount: z.string().min(1).default("secret"),
});

export type VaultProviderConfig = z.infer<typeof hashicorpVaultConfigSchema>;
