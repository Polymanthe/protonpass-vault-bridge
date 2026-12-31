import type { LoadCatalog } from "./load-catalog.ts";

/** Empty when the folder does not exist: Vault makes no distinction. */
export const listKeys = async (
  loadCatalog: LoadCatalog,
  folder: readonly string[],
): Promise<string[]> => (await loadCatalog()).list(folder);
