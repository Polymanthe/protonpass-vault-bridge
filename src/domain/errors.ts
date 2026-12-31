export type SourceErrorKind = "unauthorized" | "unavailable" | "timeout" | "invalid_response";

/** Échec d'une source de secrets. Le message finit dans les logs : il ne contient jamais de valeur. */
export class SourceError extends Error {
  override readonly name = "SourceError";

  constructor(
    readonly kind: SourceErrorKind,
    message: string,
  ) {
    super(message);
  }
}
