import { rmSync } from 'node:fs'

import type { Context } from '../core/operations.ts'
import { embeddedVersion } from '../engine/display-process.ts'
import { engineProject, type ImportCacheReport } from '../engine/godot.ts'
import {
  scenarioIteration,
  type PlayedIteration,
  type ScenarioRun,
  type ScenarioTurn,
} from './iteration.ts'
import { runRender, type Plan, type ScenarioInput } from './plan.ts'
import type { Joined } from './play-beside.ts'
import type { PlayedOn, ScenarioReuse } from './reuse.ts'
import { playRound } from './round.ts'
import { sitedPlan } from './visible-driver.ts'

/** What scenario run plays: its plans, which an earlier pass covers, its network and shot stems. */
export interface ScenarioPlay {
  readonly plans: readonly Plan[]
  readonly reuse: ScenarioReuse
  readonly network: ScenarioTurn['network']
  readonly stems: ReadonlyMap<string, string>
}

/** What a scenario run played: each run, the earlier passes it returns, and the import it ran first. */
export interface Played {
  readonly runs: readonly ScenarioRun[]
  readonly reused: readonly ScenarioRun[]
  readonly importCache?: ImportCacheReport | null
}

/**
 * A play as its turn found the tree: its plan, the recent peaks its copies claim by, whether the
 * tree moved since the project was built, and the import the turn ran first.
 */
export interface TurnPlan {
  readonly plan: Plan
  readonly peaksGB: ScenarioTurn['peaksGB']
  readonly moved: boolean
  readonly importCache: ImportCacheReport | null
}

/** What plays one iteration in the context its turn or join gives, with its plan as the tree has it. */
export type PlayIn<T> = (ctx: Context, now: TurnPlan) => Promise<T>

/**
 * The turns a run's plays take (turns.ts: each takes the GPU and engines it needs for itself):
 * `turn` waits for a play's, while none of the run's others play; `join` starts one beside those
 * that do, or gives undefined when it can't at once; and `playedOn` says what they all played on,
 * for the passes to keep, left out when that is the tree the run was planned on throughout.
 */
export interface IterationTurns {
  readonly turn: <T>(plan: Plan, play: PlayIn<T>) => Promise<T>
  readonly join: <T>(plan: Plan, play: PlayIn<T>) => Promise<Joined<T> | undefined>
  readonly playedOn?: () => PlayedOn
}

/**
 * The port of a run's `nth` play, from the run's own random `base`: no two of a run's plays have
 * one, as on macOS they share the machine's loopback, nor neighbours a game might open beside its
 * own.
 * @param base - The run's random number.
 * @param nth - The play.
 * @returns The port.
 */
const portOf = (base: number, nth: number): number => 24000 + ((base + nth * 97) % 10000)

/**
 * Plays the scenarios `reuse` leaves to play, `input.repeat` rounds of them, each round side by
 * side as far as the engines free allow (playRound), and keeps their passes, on the one tree they
 * all played. The plays share a private project, built in the first turn, and again in one that
 * finds the tree moved.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param scenarioPlay - The scenario play.
 * @param scenarioPlay.plans - The plans.
 * @param scenarioPlay.reuse - The reuse.
 * @param scenarioPlay.network - The network.
 * @param scenarioPlay.stems - The stems.
 * @param turns - The turns.
 * @returns The played.
 */
export async function playScenarios(
  ctx: Context,
  input: ScenarioInput,
  { plans, reuse, network, stems }: ScenarioPlay,
  turns: IterationTurns,
): Promise<Played> {
  const reused = plans.flatMap((plan) => reuse.reused.get(plan.name) ?? [])
  if (reuse.play.length === 0) return { runs: [], reused }
  // The private project, and the import the run reports: its first.
  const site: { project?: string | undefined; importCache: ImportCacheReport | null } = {
    importCache: null,
  }
  const removeProject = () => {
    if (site.project !== undefined) rmSync(site.project, { recursive: true, force: true })
    site.project = undefined
  }
  const stopped = new AbortController()
  const signal = AbortSignal.any([ctx.signal, stopped.signal])
  const portBase = Math.floor(Math.random() * 10000)
  let started = 0
  const playIn = (index: number, i: number): PlayIn<PlayedIteration> => {
    return async (now, { plan, peaksGB, moved, importCache }) => {
      site.importCache ??= importCache
      // The tree changed while the play waited for its turn: copy its imports and settings again.
      if (moved) removeProject()
      const project = (site.project ??= engineProject(now, 'scenario_project'))
      return scenarioIteration({ ...now, signal }, input, {
        network,
        project,
        plan: sitedPlan(ctx, project, plan, { index, stem: stems.get(plan.name), repeat: i }),
        i,
        port: portOf(portBase, started++),
        peaksGB,
        engineVersion: await embeddedVersion(now, runRender(input, plan)),
      })
    }
  }
  const stop = () => {
    stopped.abort(new Error('another scenario of the run could not play'))
  }
  const runs: ScenarioRun[] = []
  try {
    for (let i = 0; i < input.repeat; i++) {
      const plays = { plans: reuse.play, turns, stop, playIn: (index: number) => playIn(index, i) }
      // oxlint-disable-next-line eslint/no-await-in-loop -- a scenario's repeats never play at once
      runs.push(...(await playRound(ctx, input, plays)))
    }
  } finally {
    removeProject()
  }
  // A retry on this tree plays only what failed: keep's passes are the runs that passed.
  reuse.keep(runs, turns.playedOn?.())
  return { runs, reused, importCache: site.importCache }
}
