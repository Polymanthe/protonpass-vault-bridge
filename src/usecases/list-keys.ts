import type { LoadCatalog } from "./load-catalog.ts";

/** Liste vide si le dossier n'existe pas : Vault ne fait pas la différence. */
export const listKeys = async (
  loadCatalog: LoadCatalog,
  folder: readonly string[],
): Promise<string[]> => (await loadCatalog()).list(folder);
