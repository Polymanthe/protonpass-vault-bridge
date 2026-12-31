export interface SecretField {
  name: string;
  value: string;
}

export interface Secret {
  /** Folders, then the item title: ["apps", "n8n"]. */
  path: readonly string[];
  /** A list rather than an object, so that duplicate fields can be detected. */
  fields: readonly SecretField[];
}
