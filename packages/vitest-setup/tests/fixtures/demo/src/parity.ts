#!/usr/bin/env bun
// Opens with a shebang, as a CLI does: the line before the build's `// @bun` header.
/**
 * Names a whole number's parity.
 * @param value - The number.
 * @returns 'even' or 'odd'.
 */
export function parity(value: number): string {
  if (value % 2 === 0) {
    return 'even'
  }
  return 'odd'
}
