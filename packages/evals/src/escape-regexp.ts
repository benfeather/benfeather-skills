/**
 * Escapes text for use inside a regular expression.
 *
 * @param text - Literal text.
 * @returns The pattern matching it.
 */
export function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`)
}
