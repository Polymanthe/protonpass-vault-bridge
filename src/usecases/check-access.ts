import type { LoadCatalog } from "./load-catalog.ts";

/** Rejette si le coffre est illisible : un token valide ne suffit pas à dire que tout va bien. */
export const checkAccess = async (loadCatalog: LoadCatalog): Promise<void> => {
  await loadCatalog();
};
