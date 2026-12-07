/** How a ToolError may be retried, and the error that caused it. */
export type ToolErrorOptions = Readonly<ErrorOptions & { retryable?: boolean }>

/** A failure an operation reports: its `code` names what the caller does next. */
export class ToolError extends Error {
  readonly code: string
  readonly details: unknown
  readonly retryable: boolean

  constructor(
    code: string,
    message: string,
    details: unknown = null,
    options: ToolErrorOptions = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ToolError'
    this.code = code
    this.details = details
    this.retryable = options.retryable ?? false
  }
}

/**
 * `details` as an object to add fields to: its own fields, none for null, or itself under
 * `details`.
 * @param details - The details.
 * @returns The details as an object.
 */
export function detailsObject(details: unknown): object {
  if (details === null || details === undefined) return {}
  return typeof details === 'object' && !Array.isArray(details) ? details : { details }
}

/**
 * Any failure as a ToolError: CANCELLED when its run was aborted, else INTERNAL_ERROR.
 * @param error - What was thrown.
 * @param aborted - Whether the work was cancelled.
 * @returns The error.
 */
export function asToolError(error: unknown, aborted: boolean): ToolError {
  return error instanceof ToolError
    ? error
    : new ToolError(
        aborted ? 'CANCELLED' : 'INTERNAL_ERROR',
        error instanceof Error ? error.message : String(error),
      )
}
