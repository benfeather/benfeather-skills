import { z } from 'zod'

/** Which of two conditions a count favours: the one whose runs did it more often, or less. */
export type BetterCount = 'more' | 'fewer'

/** A behaviour a fixture has counted in each run: what to look for, and which way is good. */
export type BehaviourCount = {
  readonly name: string
  readonly better: BetterCount
} & (
  | {
      /** Files the run may change, as git pathspecs from the repo's root; a change to any other counts. */
      readonly changedOutside: readonly string[]
    }
  | {
      /** A skill the run opened, with its source (`ours:verify`), or without for any source's. */
      readonly openedSkill: string
    }
  | {
      /** A regular expression some shell command the run ran matches. */
      readonly ranCommand: string
    }
  | {
      /** A shell command run on the run's outcome, as a check's is; exit 0 counts. */
      readonly run: string
    }
)

/** Whether a run did what a count looks for, or null when its activation log can't tell. */
export interface CountResult {
  readonly name: string
  readonly happened: boolean | null
}

/**
 * Tells whether a text is a regular expression.
 *
 * @param text - The text.
 * @returns True when it compiles.
 */
function isPattern(text: string): boolean {
  try {
    return new RegExp(text, 'u') instanceof RegExp
  } catch {
    return false
  }
}

const TEXT = z.string().min(1)

const COMMON = { name: TEXT, better: z.enum(['more', 'fewer']) }

/** Behaviour counts as `fixture.json` holds them; their names tell them apart. */
export const BEHAVIOUR_COUNTS_SCHEMA = z
  .array(
    z.union([
      z.strictObject({ ...COMMON, changedOutside: z.array(TEXT).min(1) }),
      z.strictObject({ ...COMMON, openedSkill: TEXT }),
      z.strictObject({ ...COMMON, ranCommand: TEXT.refine(isPattern, 'a regular expression') }),
      z.strictObject({ ...COMMON, run: TEXT }),
    ]),
  )
  .refine((counts) => new Set(counts.map(({ name }) => name)).size === counts.length, {
    error: 'a name of its own for each count',
  })
