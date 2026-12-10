/**
 * What a tool's operation prints with --json and a job records as its result, in godot-cli's and
 * blender-cli's shared shape: `error` is null on success.
 */
export interface Result {
  readonly version: 1
  readonly ok: boolean
  readonly operation: string | null
  readonly jobId: string | null
  readonly data: unknown
  readonly error: Readonly<{
    code: string
    message: string
    details: unknown
    retryable: boolean
  }> | null
}
