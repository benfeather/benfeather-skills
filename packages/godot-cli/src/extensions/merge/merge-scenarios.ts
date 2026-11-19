import { git, ToolError } from 'dev-runtime'

import { config } from '../../core/config.ts'
import { workspace } from '../../core/context.ts'
import type { Context } from '../../core/operations.ts'
import {
  affectedScenarios,
  apartIn,
  scenarioLoads,
  type Affected,
} from '../../operations/scenario-affected.ts'
import { scenarioRecipes } from '../../operations/scenario-recipes.ts'

/** The scenarios merge plays on a branch before it lands, and why. */
export interface ScenarioChoice {
  /** Smoke when it plays the whole smoke suite, else null: it plays the scenarios named. */
  readonly suite: 'smoke' | null
  /** The scenarios it plays, by name: the smoke suite's, the diff's affected ones, or none. */
  readonly scenarios: readonly string[]
  /** Why, in one line. */
  readonly reason: string
  /** The profile suite --suite played beside the diff's choice, when given. */
  readonly addedSuite?: string
}

export interface ChoiceInput {
  /** The files the branch changed against the commit it lands on. */
  readonly paths: readonly string[]
  readonly smoke: readonly string[]
  /** Globs of the paths whose change plays the whole smoke suite (scenarios.smokeWhen). */
  readonly smokeWhen: readonly string[]
  /** --smoke: play the whole suite whatever the diff. */
  readonly forced: boolean
  /** What scenario affected says of the paths; called only when no smokeWhen glob matches. */
  readonly affected: (paths: readonly string[]) => Affected
}

const listed = (paths: readonly string[]) =>
  paths.length > 1 ? `${paths[0]} (and ${paths.length - 1} more)` : (paths[0] ?? '')

/** The first path a smokeWhen glob matches, with its glob. */
function blindSpot(paths: readonly string[], globs: readonly string[]) {
  const matchers = globs.map((glob) => ({ glob, matcher: new Bun.Glob(glob) }))
  for (const path of paths) {
    const hit = matchers.find(({ matcher }) => matcher.match(path))
    if (hit) return { path, glob: hit.glob }
  }
  return null
}

/**
 * The scenarios a diff plays: the whole smoke suite when forced, when a path matches smokeWhen
 * (what affected-scenario discovery can't see through). Otherwise, play the checks scenario
 * affected names, including the fallback and declared matches for files every check loads.
 */
export function chooseScenarios(input: ChoiceInput): ScenarioChoice {
  const suite = (reason: string): ScenarioChoice => ({
    suite: 'smoke',
    scenarios: input.smoke,
    reason: `${reason}: the whole smoke suite.`,
  })
  if (input.forced) return suite('--smoke given')
  const blind = blindSpot(input.paths, input.smokeWhen)
  if (blind) return suite(`${blind.path} matches scenarios.smokeWhen's ${blind.glob}`)
  const found =
    input.paths.length > 0
      ? input.affected(input.paths)
      : { scenarios: [], everyScenario: [], noScenario: [], sweeps: [] }
  const names = found.scenarios.map((scenario) => scenario.name)
  if (found.everyScenario.length > 0) {
    const reason = `Every scenario loads ${listed(found.everyScenario)}`
    const onlySmoke =
      names.every((name) => input.smoke.includes(name)) &&
      input.smoke.every((name) => names.includes(name))
    if (found.everyScenarioFallback === undefined || onlySmoke) return suite(reason)
    const selection =
      found.everyScenarioFallback === 'smoke'
        ? 'the smoke suite and additional affected checks'
        : 'all check scenarios'
    return { suite: null, scenarios: names, reason: `${reason}: ${selection}.` }
  }
  if (names.length === 0)
    return {
      suite: null,
      scenarios: [],
      reason: `No scenario covers or loads the ${input.paths.length} changed files: none played.`,
    }
  return {
    suite: null,
    scenarios: names,
    reason: `scenario affected names ${names.join(', ')} for the ${input.paths.length} changed files; smokeWhen matches none.`,
  }
}

/** The choice with a profile suite played beside it, its shot scenarios included. */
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

/** What the run asks for: --smoke, and the profile suite --suite plays beside the diff's choice. */
export interface ScenarioAsk {
  readonly forced: boolean
  readonly suite: string | undefined
}

/**
 * The scenarios merge plays in the worktree, for the files its HEAD changed since it left
 * `upstream` (their merge base), by the worktree's own profile; null when that has no smoke suite.
 *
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
      `${worktree}'s profile has no scenario suite ${ask.suite} (it has ${Object.keys(profile.suites).join(', ')}); nothing was pushed. Run merge again with one of those.`,
      { state: 'smoke-failed', worktree },
    )
  const base = git(worktree, ['merge-base', upstream, 'HEAD'])
  const paths = git(worktree, ['diff', '--name-only', '-z', base, 'HEAD'])
    .split('\0')
    .filter(Boolean)
  const choice = chooseScenarios({
    paths,
    smoke,
    smokeWhen: profile.smokeWhen,
    forced: ask.forced,
    affected: (changed) => {
      const recipes = scenarioRecipes({ ...ctx, ws })
      return affectedScenarios(
        changed,
        recipes,
        (checks) => scenarioLoads(ws, checks),
        apartIn(ws, base),
      )
    },
  })
  return ask.suite === undefined || added === undefined
    ? choice
    : addSuite(choice, ask.suite, added)
}
