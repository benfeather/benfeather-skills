/**
 * Lets one kind of file error pass.
 *
 * @param error - The error.
 * @param code - The kind to let pass, such as `ENOENT`.
 * @throws The error, when it is of another kind.
 */
export function passOver(error: unknown, code: string): void {
  if (!(error instanceof Error && 'code' in error && error.code === code)) throw error
}
