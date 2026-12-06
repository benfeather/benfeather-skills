/**
 * The house size budgets. Set on 2026-12-07 from the 39 skills then installed (Ben's and Matt
 * Pocock's), which M1 imports verbatim:
 *
 * - Descriptions ran 29 to 421 characters, median about 150; 7 exceeded 250. The spec's hard
 *   limit is 1024, but every description loads into every session, so the budget sits near the
 *   upper quartile.
 * - `SKILL.md` ran 177 bytes to 12.6 KB, median about 4.4 KB; 4 exceeded 10 KB. The spec
 *   recommends under 5000 tokens (about 20 KB); 10 KB keeps the body well under it, as spec #1 asks.
 *
 * Skills over budget at import go in the ratchet allowlist.
 */
export const BUDGETS = {
  descriptionChars: 250,
  skillMdBytes: 10_000,
} as const
