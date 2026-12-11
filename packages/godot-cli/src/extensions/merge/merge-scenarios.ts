import { ToolError } from '@benfeather-skills/engine-runtime'

import { changeSet } from '../../change/change-set.ts'
import { config } from '../../core/config.ts'
import { workspace } from '../../core/context.ts'
import type { Context } from '../../core/operations.ts'
import {
  affectedScenarios,
  apartIn,
  scenarioLoads,
  type Affected,
} from '../../scenario/affected-scenarios.ts'
import { scenarioRecipes } from '../../scenario/recipes.ts'

/** The scenarios merge plays on a branch before it lands, and why. */
export interface ScenarioChoice {
  /** Smoke when the choice holds the whole smoke suite, else null. */
  readonly suite: 'smoke' | null
  /**
   * The scenarios it plays, by name: the smoke suite's when it is added, the checks scenario
   * affected names for the diff, and with --sweeps the sweeps it names; or none.
   */
  readonly scenarios: readonly string[]
  /** Why, in a sentence for each source. */
  readonly reason: string
  /** The profile suite --suite played beside the diff's choice, when given. */
  readonly addedSuite?: string
}

export interface ChoiceInput {
  /** The files the branch changed against the commit it lands on. */
  readonly paths: readonly string[]
  readonly smoke: readonly string[]
  /** Globs of the paths whose change adds the whole smoke suite (scenarios.smokeWhen). */
  readonly smokeWhen: readonly string[]
  /** --smoke: add the whole suite whatever the diff. */
  readonly forced: boolean
  /** --sweeps: play the sweeps scenario affected names for the paths too. */
  readonly sweeps: boolean
  /** What scenario affected says of the paths. */
  readonly affected: (paths: readonly string[]) => Affected
}

const nothing: Affected = { scenarios: [], everyScenario: [], noScenario: [], sweeps: [] }

const namesOf = (found: readonly { readonly name: string }[]) => found.map(({ name }) => name)

const listed = (paths: readonly string[]) =>
  `${paths.slice(0, 1).join('')}${paths.length > 1 ? ` (and ${paths.length - 1} more)` : ''}`

/**
 * The first path a smokeWhen glob matches, with its glob.
 * @param paths - The paths.
 * @param globs - The globs.
 * @returns The first path a smokeWhen glob matches, with its glob.
 */
function blindSpot(paths: readonly string[], globs: readonly string[]) {
  const matchers = globs.map((glob) => ({ glob, matcher: new Bun.Glob(glob) }))
  for (const path of paths) {
    const hit = matchers.find(({ matcher }) => matcher.match(path))
    if (hit) return { path, glob: hit.glob }
  }
  return null
}

/**
 * Why the whole smoke suite is added whatever discovery names, or null when nothing asks for it.
 * @param input - The input.
 * @returns Why the whole smoke suite is added whatever discovery names, or null when nothing asks
 *   for it.
 */
function smokeCause(input: ChoiceInput): string | null {
  if (input.forced) return '--smoke given'
  const blind = blindSpot(input.paths, input.smokeWhen)
  return blind === null ? null : `${blind.path} matches scenarios.smokeWhen's ${blind.glob}`
}

/**
 * What scenario affected names for the paths, as a sentence.
 * @param found - What was found.
 * @param count - The count.
 * @returns What scenario affected names for the paths, as a sentence.
 */
function affectedSentence(found: Affected, count: number): string {
  const names = namesOf(found.scenarios).join(', ')
  if (found.everyScenario.length > 0) {
    const selection =
      found.everyScenarioFallback === 'all' ? 'all check scenarios' : 'the smoke suite'
    return `Every scenario loads ${listed(found.everyScenario)}: scenario affected names ${selection} and the checks covering it (${names}).`
  }
  if (names === '') return `No scenario covers or loads the ${count} changed files.`
  return `scenario affected names ${names} for the ${count} changed files.`
}

/**
 * What --sweeps adds, as a sentence.
 * @param sweeps - The sweeps.
 * @returns What.
 */
const sweepsSentence = (sweeps: readonly string[]) =>
  sweeps.length === 0
    ? '--sweeps: scenario affected names no sweep for them.'
    : `--sweeps adds the sweeps it names: ${sweeps.join(', ')}.`

/**
 * The scenarios a diff plays: the checks scenario affected names for it (the smoke suite among them
 * for a file every check loads), with the whole smoke suite added when forced or when a path
 * matches smokeWhen (what affected-scenario discovery can't see through), and with --sweeps the
 * sweeps it names.
 * @param input - The input.
 * @returns The scenarios a diff plays.
 */
export function chooseScenarios(input: ChoiceInput): ScenarioChoice {
  const found = input.paths.length > 0 ? input.affected(input.paths) : nothing
  const cause = smokeCause(input)
  const sweeps = input.sweeps ? namesOf(found.sweeps) : []
  const scenarios = [
    ...new Set([...(cause === null ? [] : input.smoke), ...namesOf(found.scenarios), ...sweeps]),
  ]
  const sentences = [
    ...(cause === null ? [] : [`${cause}: the whole smoke suite.`]),
    affectedSentence(found, input.paths.length),
    ...(input.sweeps ? [sweepsSentence(sweeps)] : []),
    ...(scenarios.length === 0 ? ['None played.'] : []),
  ]
  return {
    suite: cause !== null || found.everyScenarioFallback === 'smoke' ? 'smoke' : null,
    scenarios,
    reason: sentences.join(' '),
  }
}

/**
 * The choice with a profile suite played beside it, its shot scenarios included.
 * @param choice - The choice.
 * @param name - The name.
 * @param scenarios - The scenarios.
 * @returns The choice with a profile suite played beside it, its shot scenarios included.
 */
export function addSuite(
  choice: ScenarioChoice,
  name: string,
  scenarios: readonly string[],
): ScenarioChoice {
  return {
    ...choice,
    scenarios: [...new Set([...choice.scenarios, ...scenarios])],
    reason: `${choice.reason} Suite ${name} too (--suite).`,
    addedSuite: name,
  }
}

/**
 * What the run asks for: --smoke, --sweeps, and the profile suite --suite plays beside the diff's
 * choice.
 */
export interface ScenarioAsk {
  readonly forced: boolean
  readonly sweeps: boolean
  readonly suite: string | undefined
}

/**
 * The scenarios merge plays in the worktree, for the files its HEAD changed since it left
 * `upstream` (their merge base), by the worktree's own profile; null when that has no smoke suite.
 *
 * @param ctx - The operation's context.
 * @param worktree - The worktree.
 * @param upstream - The upstream.
 * @param ask - What is asked.
 * @returns The scenarios merge plays in the worktree, for the files its HEAD changed since it left
 *   `upstream`.
 * @throws ToolError UNKNOWN_SUITE when the profile has no suite by --suite's name.
 */
export function mergeScenarios(
  ctx: Context,
  worktree: string,
  upstream: string,
  ask: ScenarioAsk,
): ScenarioChoice | null {
  const ws = workspace(worktree)
  const profile = config(ws).scenarios
  const smoke = profile?.suites['smoke']
  if (profile === undefined || smoke === undefined) return null
  const added = ask.suite === undefined ? undefined : profile.suites[ask.suite]
  if (ask.suite !== undefined && added === undefined)
    throw new ToolError(
      'UNKNOWN_SUITE',
      `${worktree}'s profile has no scenario suite ${ask.suite} (it has ${Object.keys(profile.suites).join(', ')}). Run merge check again with one of those.`,
      { state: 'smoke-failed', worktree },
    )
  // Merge checks that the worktree holds only its HEAD, so its change since upstream is HEAD's.
  const change = changeSet(ws, { kind: 'since', ref: upstream })
  const paths = change.paths.map((path) => path.path)
  const choice = chooseScenarios({
    paths,
    smoke,
    smokeWhen: profile.smokeWhen,
    forced: ask.forced,
    sweeps: ask.sweeps,
    affected: (changed) => {
      const recipes = scenarioRecipes({ ...ctx, ws })
      return affectedScenarios(
        changed,
        recipes,
        (checks) => scenarioLoads(ws, checks),
        apartIn(ws, (path) => change.text(path, 'before')),
      )
    },
  })
  return ask.suite === undefined || added === undefined
    ? choice
    : addSuite(choice, ask.suite, added)
}
