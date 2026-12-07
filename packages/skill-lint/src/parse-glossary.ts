/** A defined term: the bold text that opens a line, before its colon. */
const TERM = /(?<=^\*\*)[^*]+(?=\*\*:)/gmu

/**
 * Reads the terms a `GLOSSARY.md` defines, in the format the `domain-modeling` skill sets out.
 *
 * @param text - The glossary's text; empty when the repo has none.
 * @returns Each defined term, in file order.
 */
export function parseGlossary(text: string): string[] {
  return text.match(TERM) ?? []
}
