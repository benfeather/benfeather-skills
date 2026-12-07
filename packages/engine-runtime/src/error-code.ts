/**
 * A Node system error's code ('ENOENT', 'EEXIST'), or undefined for any other value.
 * @param error - What was thrown.
 * @returns The code, or undefined.
 */
export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}
