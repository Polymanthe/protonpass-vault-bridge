import type { ReadResult } from "../domain/catalog.ts";
import type { LoadCatalog } from "./load-catalog.ts";

export const readSecret = async (
  loadCatalog: LoadCatalog,
  path: readonly string[],
): Promise<ReadResult> => (await loadCatalog()).read(path);
