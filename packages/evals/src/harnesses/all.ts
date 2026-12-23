import { EvalsError } from '../evals-error.ts'
import type { Harness } from '../harness.ts'
import { claude } from './claude.ts'
import { codex } from './codex.ts'

/** Every supported harness, by name. */
export const HARNESSES: ReadonlyMap<string, Harness> = new Map(
  [claude, codex].map((harness) => [harness.name, harness]),
)

/** Where any supported harness loads a repo's own skills from, so every run's clone lacks them all. */
export const PROJECT_SKILL_DIRS: readonly string[] = [...HARNESSES.values()].flatMap(
  (harness) => harness.projectSkillDirs,
)

/**
 * How long a grader session may run before its judgement fails. The pilot's judgements took
 * about 25 s each, so this is over ten times that, and a sixth of an agent run's 30 minutes.
 */
export const GRADER_TIMEOUT_MS = 5 * 60 * 1000

/**
 * A harness that judges on a model of its own, whatever its tiers run on. `judge` asks a grader's
 * standard tier, at medium effort, so that tier is the one replaced.
 *
 * @param harness - The grader's harness.
 * @param model - The model it judges on.
 * @returns The grader.
 */
function gradingOn(harness: Harness, model: string): Harness {
  return { ...harness, models: { ...harness.models, standard: model } }
}

/** Each harness's grader: the other provider's. */
const GRADERS: ReadonlyMap<string, Harness> = new Map([
  [claude.name, gradingOn(codex, 'gpt-6.3-astra')],
  [codex.name, claude],
])

/**
 * Picks who grades a harness's runs: the other provider's harness, so no model judges its own.
 *
 * @param harness - The runs' harness.
 * @returns The grader's harness, whose standard tier is the model it judges on.
 * @throws EvalsError `bad-run` when the harness is not one this package supports.
 */
export function graderFor(harness: string): Harness {
  const grader = GRADERS.get(harness)
  if (grader === undefined) throw new EvalsError('bad-run', `no grader for ${harness} runs`)
  return grader
}
