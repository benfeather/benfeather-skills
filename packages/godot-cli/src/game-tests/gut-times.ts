// How long each GUT test file plays, kept across every checkout of a repository in its main
// checkout's state, so a wide run can split its files into shards of even seconds (shards.ts). One
// JSON line a file a run, appended a run at a time; the history is advisory, so a torn or foreign
// line is skipped and a line lost to a concurrent trim costs only balance.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { appendHistory } from '../core/history-file.ts'
import { median } from '../scene/motion.ts'
import type { GateTestResult } from './junit.ts'

/** One file's play: its path under the project, its test functions' seconds, and when. */
const gutTime = z.object({
  test: z.string(),
  seconds: z.number().nonnegative().refine(Number.isFinite),
  at: z.iso.datetime(),
})
type GutTime = z.infer<typeof gutTime>

/** The plays a file's median is taken over: recent enough to follow a file as it changes. */
const recentPlays = 5
/** Past this size, the history keeps only its newest lines. */
const trimBytes = 2_000_000
const keptLines = 10_000

/**
 * The history's file, in the main checkout's state, shared by its worktrees.
 * @param ws - The checkout.
 * @returns The history's file, in the main checkout's state, shared by its worktrees.
 */
export const gutTimesFile = (ws: Pick<Workspace, 'mainRoot'>): string =>
  join(ws.mainRoot, '.tmp/godot-cli/gut-times.jsonl')

/**
 * Appends the seconds of each file the run played any test of, trimming the history past its size.
 * @param ws - The checkout.
 * @param results - The results.
 * @param at - Where it is.
 */
export async function recordGutTimes(
  ws: Pick<Workspace, 'mainRoot'>,
  results: readonly GateTestResult[],
  at = new Date().toISOString(),
): Promise<void> {
  const lines = results
    .filter((r) => r.ran > 0)
    .map((r) => JSON.stringify({ test: r.test, seconds: r.seconds, at } satisfies GutTime))
  await appendHistory(gutTimesFile(ws), lines, { trimBytes, keptLines })
}

/**
 * The play on a line, or undefined for a torn, foreign or invalid one.
 * @param line - The line.
 * @returns The play on a line, or undefined for a torn, foreign or invalid one.
 */
function parseLine(line: string): GutTime | undefined {
  try {
    return gutTime.safeParse(JSON.parse(line)).data
  } catch {
    return undefined
  }
}

/**
 * Each file's median seconds over its last plays, from the history.
 * @param ws - The checkout.
 * @returns Each file's median seconds over its last plays, from the history.
 */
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
