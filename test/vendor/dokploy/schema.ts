/**
 * Extrait de packages/server/src/db/schema/vault-provider.ts (Dokploy v0.32.2), réduit au
 * fournisseur HashiCorp. tsconfig.json fait pointer "@dokploy/server/db/schema" ici.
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
