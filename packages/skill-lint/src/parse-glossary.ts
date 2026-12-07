/** A defined term: a line that opens with the term in bold, then a colon. */
const TERM = /^\*\*(?<term>[^*]+)\*\*:/gmu

/**
 * Reads the terms a `GLOSSARY.md` defines, in the format the `domain-modeling` skill sets out.
 *
 * @param text - The glossary's text; empty when the repo has none.
 * @returns Each defined term, in file order.
 */
export function parseGlossary(text: string): string[] {
  return [...text.matchAll(TERM)].flatMap((match) => match.groups?.term ?? [])
}
