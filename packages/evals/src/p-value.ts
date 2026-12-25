/** The smallest p-value shown as a number; a smaller one reads as under it, never as zero. */
const SMALLEST_P = 0.001

/**
 * Formats a p-value to three places.
 *
 * @param value - A p-value.
 * @returns The text, such as `p 0.015`.
 */
export function pValue(value: number): string {
  return value < SMALLEST_P ? `p < ${SMALLEST_P}` : `p ${value.toFixed(3)}`
}
