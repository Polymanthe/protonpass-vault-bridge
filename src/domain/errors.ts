export type SourceErrorKind = "unauthorized" | "unavailable" | "timeout" | "invalid_response";

/** A secret source failure. The message ends up in the logs, so it never contains a value. */
export class SourceError extends Error {
  override readonly name = "SourceError";

  constructor(
    readonly kind: SourceErrorKind,
    message: string,
  ) {
    super(message);
  }
}
