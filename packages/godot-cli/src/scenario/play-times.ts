// How long each registered scenario plays, kept across every checkout of a repository in its main
// checkout's state, so scenario list and scenario affected can say what a run costs and a slow
// recipe is seen before it holds up everyone's runs. One JSON line a play; a line is short enough
// that concurrent appends from several checkouts never interleave.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { median } from '../scene/motion.ts'
import { runRender } from './plan.ts'
import type { RecipeView } from './recipes.ts'

/**
 * One play: the scenario, how it drew, its wall time after its waits, the most one of its processes
 * held resident and the limit it ran under (when the limit was on), and whether it passed.
 */
export interface PlayTime {
  readonly name: string
  readonly render: string
  readonly seconds: number
  readonly peakGB?: number
  readonly limitGB?: number
  readonly ok: boolean
  readonly at: string
}

/**
 * A scenario's recent cost as it draws one way: the median of its last plays, how many, and how;
 * the most one process held over those that measured it, and the limit the latest ran under.
 */
export interface PlayCost {
  readonly seconds: number
  readonly plays: number
  readonly render: string
  readonly peakGB?: number
  readonly limitGB?: number
}

/** The plays a median is taken over: recent enough to follow a recipe as it changes. */
const recentPlays = 20
/** Past this size, the history keeps only its newest lines. */
const trimBytes = 1_000_000
const keptLines = 4000

/** The history's file, in the main checkout's state, shared by its worktrees. */
export const playTimesFile = (ws: Pick<Workspace, 'mainRoot'>): string =>
  join(ws.mainRoot, '.tmp/godot-dev/scenario-times.jsonl')

/** Appends one play to the history, trimming it once it grows past its size. */
export function recordPlayTime(ws: Pick<Workspace, 'mainRoot'>, play: PlayTime): void {
  const file = playTimesFile(ws)
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify(play)}\n`)
  if (statSync(file).size <= trimBytes) return
  const kept = readFileSync(file, 'utf8').trimEnd().split('\n').slice(-keptLines)
  // A play appended between the read and the rename is lost: the history is advisory.
  const scratch = `${file}.${String(process.pid)}`
  writeFileSync(scratch, `${kept.join('\n')}\n`)
  renameSync(scratch, file)
}

/** Whether a parsed line is a play, so a torn or foreign line is skipped. */
function isPlay(value: unknown): value is PlayTime {
  if (typeof value !== 'object' || value === null) return false
  const play = value as Partial<Record<keyof PlayTime, unknown>>
  return (
    typeof play.name === 'string' &&
    typeof play.render === 'string' &&
    typeof play.seconds === 'number' &&
    typeof play.ok === 'boolean'
  )
}

/**
 * The most one process held over the plays that measured it, a limit's worth being the number
 * memoryGB is set by, and the limit the latest of them ran under.
 */
function peakOf(plays: readonly PlayTime[]): Pick<PlayCost, 'peakGB' | 'limitGB'> {
  const measured = plays.filter((play) => typeof play.peakGB === 'number')
  const latest = measured.at(-1)
  if (latest === undefined) return {}
  return {
    peakGB: Math.max(...measured.map((play) => play.peakGB ?? 0)),
    ...(latest.limitGB === undefined ? {} : { limitGB: latest.limitGB }),
  }
}

/** Each scenario's recent costs, one for each way it drew (gpu, software, headless). */
export type PlayCosts = ReadonlyMap<string, ReadonlyMap<string, PlayCost>>

/**
 * Each scenario's cost over its recent plays, passed or not, from the history, apart for each way
 * it drew: a headless play costs a fraction of a drawn one.
 */
export function playCosts(ws: Pick<Workspace, 'mainRoot'>): PlayCosts {
  const file = playTimesFile(ws)
  const costs = new Map<string, Map<string, PlayCost>>()
  if (!existsSync(file)) return costs
  const plays = new Map<string, PlayTime[]>()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line === '') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (!isPlay(parsed)) continue
    const key = JSON.stringify([parsed.name, parsed.render])
    const seen = plays.get(key) ?? []
    seen.push(parsed)
    plays.set(key, seen)
  }
  for (const all of plays.values()) {
    const recent = all.slice(-recentPlays)
    const { name, render } = all[0] ?? { name: '', render: '' }
    const byRender = costs.get(name) ?? new Map<string, PlayCost>()
    byRender.set(render, {
      seconds: Math.round(median(recent.map((play) => play.seconds))),
      plays: recent.length,
      render,
      ...peakOf(recent),
    })
    costs.set(name, byRender)
  }
  return costs
}

/**
 * The most one process of `name` held over its recent plays, for each way it drew that measured
 * one: each copy of its next run claims its own way's of the machine's engine memory with
 * headroom.
 */
export function recentPeaks(
  ws: Pick<Workspace, 'mainRoot'>,
  name: string,
): Partial<Record<string, number>> {
  const peaks: Partial<Record<string, number>> = {}
  for (const [render, cost] of playCosts(ws).get(name) ?? [])
    if (cost.peakGB !== undefined) peaks[render] = cost.peakGB
  return peaks
}

/** What a registered recipe costs to play as it draws when the run doesn't say otherwise. */
export function recipeCost(
  costs: PlayCosts,
  name: string,
  recipe: RecipeView,
): PlayCost | undefined {
  return costs.get(name)?.get(runRender({}, { recipe, args: recipe.args }))
}

/**
 * A cost as scenario list and affected show it: `~63 s gpu (median of 16), peak 5.9 GB of 6`, its
 * peak the most one process held.
 */
export function costText(cost: PlayCost): string {
  const time = `~${String(cost.seconds)} s ${cost.render} (median of ${String(cost.plays)})`
  if (cost.peakGB === undefined) return time
  const limit = cost.limitGB === undefined ? '' : ` of ${String(cost.limitGB)}`
  return `${time}, peak ${String(cost.peakGB)} GB${limit}`
}
