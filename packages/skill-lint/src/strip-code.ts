const FENCE = /^\s*(```|~~~)/u
const INLINE_CODE = /`[^`]*`/gu

/**
 * Blanks a Markdown document's fenced code blocks and inline code spans, keeping its line count,
 * so a scan of what remains sees only prose and the line numbers still hold.
 *
 * @param text - The Markdown document.
 * @returns The document's lines, code blanked.
 */
export function stripCode(text: string): string[] {
  let inFence = false
  return text.split('\n').map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence
      return ''
    }
    return inFence ? '' : line.replaceAll(INLINE_CODE, '')
  })
}
