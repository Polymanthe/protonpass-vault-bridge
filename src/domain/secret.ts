export interface SecretField {
  name: string;
  value: string;
}

export interface Secret {
  /** Dossiers puis titre de l'élément : ["apps", "n8n"]. */
  path: readonly string[];
  /** Une liste, et non un objet, pour pouvoir détecter les champs en double. */
  fields: readonly SecretField[];
}
