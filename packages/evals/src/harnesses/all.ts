import { EvalsError } from '../evals-error.ts'
import type { Harness } from '../harness.ts'
import { claude } from './claude.ts'
import { codex } from './codex.ts'

/** Every supported harness, by name. */
export const HARNESSES: ReadonlyMap<string, Harness> = new Map(
  [claude, codex].map((harness) => [harness.name, harness]),
)

/** Each harness's grader: the other provider's. */
const GRADERS: ReadonlyMap<string, Harness> = new Map([
  [claude.name, codex],
  [codex.name, claude],
])

/**
 * Picks who grades a harness's runs: the other provider's harness, so no model judges its own.
 *
 * @param harness - The runs' harness.
 * @returns The grader's harness.
 * @throws EvalsError `bad-run` when the harness is not one this package supports.
 */
export function graderFor(harness: string): Harness {
  const grader = GRADERS.get(harness)
  if (grader === undefined) throw new EvalsError('bad-run', `no grader for ${harness} runs`)
  return grader
}
