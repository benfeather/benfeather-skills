// How long each GUT test file plays, kept across every checkout of a repository in its main
// checkout's state, so a wide run can split its files into shards of even seconds (shards.ts). One
// JSON line a file a run, appended a run at a time; the history is advisory, so a torn or foreign
// line is skipped and a line lost to a concurrent trim costs only balance.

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
import type { GateTestResult } from './junit.ts'

/** One file's play: its path under the project, its test functions' seconds, and when. */
export interface GutTime {
  readonly test: string
  readonly seconds: number
  readonly at: string
}

/** The plays a file's median is taken over: recent enough to follow a file as it changes. */
const recentPlays = 5
/** Past this size, the history keeps only its newest lines. */
const trimBytes = 2_000_000
const keptLines = 10_000

/** The history's file, in the main checkout's state, shared by its worktrees. */
export const gutTimesFile = (ws: Pick<Workspace, 'mainRoot'>): string =>
  join(ws.mainRoot, '.tmp/godot-dev/gut-times.jsonl')

/** Appends the seconds of each file the run played any test of, trimming the history past its size. */
export function recordGutTimes(
  ws: Pick<Workspace, 'mainRoot'>,
  results: readonly GateTestResult[],
  at = new Date().toISOString(),
): void {
  const lines = results
    .filter((r) => r.ran > 0)
    .map((r) => JSON.stringify({ test: r.test, seconds: r.seconds, at } satisfies GutTime))
  if (lines.length === 0) return
  const file = gutTimesFile(ws)
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${lines.join('\n')}\n`)
  if (statSync(file).size <= trimBytes) return
  const kept = readFileSync(file, 'utf8').trimEnd().split('\n').slice(-keptLines)
  const scratch = `${file}.${String(process.pid)}`
  writeFileSync(scratch, `${kept.join('\n')}\n`)
  renameSync(scratch, file)
}

/** Whether a parsed line is a play. */
function isTime(value: unknown): value is GutTime {
  if (typeof value !== 'object' || value === null) return false
  const time = value as Partial<Record<keyof GutTime, unknown>>
  return typeof time.test === 'string' && typeof time.seconds === 'number'
}

/** The parsed play on a line, or undefined for a torn or foreign one. */
function parseLine(line: string): GutTime | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return isTime(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Each file's median seconds over its last plays, from the history. */
export function gutTimes(ws: Pick<Workspace, 'mainRoot'>): Map<string, number> {
  const file = gutTimesFile(ws)
  const plays = new Map<string, number[]>()
  if (!existsSync(file)) return new Map()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const play = parseLine(line)
    if (play === undefined) continue
    plays.set(play.test, [...(plays.get(play.test) ?? []), play.seconds].slice(-recentPlays))
  }
  return new Map([...plays].map(([test, seconds]) => [test, median(seconds)]))
}
