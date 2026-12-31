import type { LoadCatalog } from "./load-catalog.ts";

/** Rejects if the vault cannot be read: a valid token alone does not mean all is well. */
export const checkAccess = async (loadCatalog: LoadCatalog): Promise<void> => {
  await loadCatalog();
};
