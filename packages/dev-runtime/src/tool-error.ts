/** A failure an operation reports: its `code` names what the caller does next. */
export class ToolError extends Error {
  readonly code: string
  readonly details: unknown
  readonly retryable: boolean

  constructor(code: string, message: string, details: unknown = null, retryable = false) {
    super(message)
    this.name = 'ToolError'
    this.code = code
    this.details = details
    this.retryable = retryable
  }
}

/** Any failure as a ToolError: CANCELLED when its run was aborted, else INTERNAL_ERROR. */
export function asToolError(error: unknown, aborted: boolean): ToolError {
  return error instanceof ToolError
    ? error
    : new ToolError(
        aborted ? 'CANCELLED' : 'INTERNAL_ERROR',
        error instanceof Error ? error.message : String(error),
      )
}
