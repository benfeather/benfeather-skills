/** The text with the span from `start` to `end` replaced. */
export function splice(
  text: string,
  span: Readonly<{ start: number; end: number }>,
  replacement: string,
): string {
  return text.slice(0, span.start) + replacement + text.slice(span.end)
}
