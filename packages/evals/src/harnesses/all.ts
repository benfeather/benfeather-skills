import { EvalsError } from '../evals-error.ts'
import type { Harness } from '../harness.ts'
import { claude, claudeGrader, lean, leanAsker } from './claude.ts'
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

/** Each harness's default grader: Claude Code, on a model that none of the harness's tiers runs. */
const GRADERS: ReadonlyMap<string, Harness> = new Map([
  [claude.name, gradingOn(claudeGrader, 'claude-sonnet-5-6')],
  [codex.name, claudeGrader],
])

/**
 * Picks who grades a harness's runs by default: a model none of its tiers runs, so none judges
 * its own work. It may be the runs' own provider's, which favours no condition, since a
 * cohort's conditions all ran on one model.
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

/**
 * Picks who answers the asked checks of a harness's runs: its default grader, whatever grader a
 * scorecard is told to use, so that a check finds the same wherever it runs.
 *
 * @param harness - The runs' harness.
 * @returns The grader, called leanly.
 * @throws EvalsError `bad-run` when the harness is not one this package supports.
 */
export function askedGraderFor(harness: string): Harness {
  return leanAsker(graderFor(harness))
}

/**
 * Reads a grader chosen by name, in place of {@link graderFor}'s.
 *
 * @param name - `<harness>:<model>`, such as `codex:gpt-6.3-astra`.
 * @returns The grader's harness, whose standard tier is the model it judges on, or undefined
 *   when the name holds no supported harness or no model.
 */
export function namedGrader(name: string): Harness | undefined {
  const colon = name.indexOf(':')
  const harness = HARNESSES.get(name.slice(0, Math.max(colon, 0)))
  const model = name.slice(colon + 1)
  if (harness === undefined || model === '') return undefined
  return gradingOn(harness === claude ? claudeGrader : harness, model)
}

/**
 * Makes a grader judge in its harness's lean call.
 *
 * @param grader - The grader.
 * @returns The grader, or undefined when its harness has no lean call: only Claude Code does.
 */
export function leanGrader(grader: Harness): Harness | undefined {
  return grader.name === claude.name ? lean(grader) : undefined
}
