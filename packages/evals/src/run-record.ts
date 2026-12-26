import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Activation } from './activation-log.ts'
import type { Effort, Tier } from './harness.ts'
import { passOver } from './pass-over.ts'
import type { Tokens } from './transcript.ts'

/**
 * How a run's temporary folder, holding its clone and sandbox HOME, is named: this, then
 * `mkdtemp`'s random suffix.
 */
export const RUN_WORK_PREFIX = 'evals-run-'

/** The files of a run folder, by role. */
export const RUN_FILES = {
  /** The run's facts: {@link RunRecord} as JSON. */
  record: 'run.json',
  /** The skill files the agent opened: {@link Activation}[] as JSON. */
  activation: 'activation.json',
  /** The harness's machine-readable transcript, verbatim. */
  transcript: 'transcript.jsonl',
  stderr: 'stderr.log',
  /** The worktree's change against the pinned commit, committed or not. */
  diff: 'diff.patch',
  /**
   * What the fixture's checks and counts found, as `check-record.ts` reads it; absent for a trigger run, and
   * for a run recorded before checks were, until a scorecard replays them.
   */
  checks: 'checks.json',
} as const

/** The machine's load averages over the last 1, 5 and 15 minutes. */
export type LoadAverage = readonly number[]

/** The machine a run is on, and how busy it is now. */
export interface HostState {
  readonly name: string
  /** The processors its programs can use. */
  readonly cores: number
  readonly load: LoadAverage
}

/** The machine a run was made on, and how busy it was. */
export interface RunMachine extends Omit<HostState, 'load'> {
  /** Its load before the run's clone was made, and once its agent had exited. */
  readonly load: { readonly start: LoadAverage; readonly end: LoadAverage }
}

/** How a trigger run was cut short. */
export interface Trigger {
  /** The turns it was given. */
  readonly maxTurns: number
  /** Whether the limit ended it, rather than its agent finishing or failing within it. */
  readonly stopped: boolean
}

/** What one run was and what it cost. */
export interface RunRecord {
  readonly fixture: string
  readonly commit: string
  readonly condition: string
  /** The condition's skills. */
  readonly skills: readonly string[]
  /** The words of the condition's skill text, as `countWords` counts them. */
  readonly words: number
  /** The commit each of the condition's skill sources was built from, by source. */
  readonly revisions: Readonly<Record<string, string>>
  /** The user-level instructions the agent got, verbatim. */
  readonly instructions: string
  readonly harness: string
  readonly tier: Tier
  readonly model: string
  readonly effort: Effort
  /** ISO 8601. */
  readonly startedAt: string
  readonly durationMs: number
  /** Where it ran, and how loaded that machine was, so a run cut short by other work shows it. */
  readonly machine: RunMachine
  readonly exitCode: number
  /** Whether the transcript reached the harness's end-of-run event. */
  readonly completed: boolean
  readonly turns: number
  readonly tokens: Tokens
  readonly costUsd: number | null
  /**
   * The folders removed from the clone before the agent started, relative to its root: each
   * place a supported harness loads a repo's own skills from.
   */
  readonly strippedSkillDirs: readonly string[]
  /** The skills the harness reported loading at start, or null when it doesn't say. */
  readonly visibleSkills: readonly string[] | null
  /** The MCP servers the harness reported loading at start, or null when it doesn't say. */
  readonly mcpServers: readonly string[] | null
  /** Whether the agent could see nothing of the machine but its own folders and the programs it runs. */
  readonly sealed: boolean
  /** Why it wasn't sealed, or null when it was. */
  readonly sealRefusal: string | null
  /** The fixture's rubric, keep rule, checks and check scripts when it ran, as `registrationOf` digests them. */
  readonly registration: string
  /**
   * Present on a trigger run alone: one stopped after a few turns to see which skills its agent
   * opens. Its work is unfinished, so it is never graded or counted toward a cohort.
   */
  readonly trigger?: Trigger
}

/** How a run ended, in a few words, and whether that is how it was meant to. */
export interface Ending {
  readonly ok: boolean
  readonly text: string
}

/**
 * Says how a run ended. A trigger run stopped at its turn limit ended as it was meant to, though
 * its CLI reports a failure.
 *
 * @param record - The run's record.
 * @returns Its ending, which isn't ok when the agent failed or was cut off.
 */
export function endingOf(record: RunRecord): Ending {
  if (record.trigger?.stopped === true) return { ok: true, text: 'stopped at its turn limit' }
  const text = record.completed ? 'completed' : 'incomplete'
  return { ok: record.exitCode === 0 && record.completed, text }
}

/** Everything a run folder holds. */
export interface Run {
  readonly record: RunRecord
  readonly activation: readonly Activation[]
  readonly transcript: string
  readonly stderr: string
  readonly diff: string
}

/**
 * Formats a value as the run folder's JSON files hold it.
 *
 * @param value - The value.
 * @returns Indented JSON with a trailing newline.
 */
export function toJson(value: unknown): string {
  return `${JSON.stringify(value, undefined, 2)}\n`
}

/**
 * Makes a run's folder, named by when the run started, its harness and its condition. Runs alike in
 * all three differ in further digits of the starting time's fraction, so every name keeps its shape
 * and sorts within its millisecond.
 *
 * @param parent - The fixture's folder of runs.
 * @param record - The run's record.
 * @param taken - How many runs alike were found to have a folder.
 * @returns The new folder, which no other run has.
 */
async function claimRunDir(parent: string, record: RunRecord, taken = 0): Promise<string> {
  const { startedAt, harness, condition } = record
  const time = startedAt.replaceAll(':', '-').replace(/Z$/u, `${taken === 0 ? '' : taken}Z`)
  const dir = join(parent, `${time}-${harness}-${condition}`)
  try {
    await mkdir(dir)
    return dir
  } catch (error) {
    passOver(error, 'EEXIST')
    return claimRunDir(parent, record, taken + 1)
  }
}

/**
 * Writes a run to a folder of its own, so a run never overwrites another or is lost to one.
 *
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param run - What to write.
 * @returns The new folder, `<runsDir>/<fixture>/<startedAt>-<harness>-<condition>`.
 */
export async function writeRun(runsDir: string, run: Run): Promise<string> {
  const parent = join(runsDir, run.record.fixture)
  await mkdir(parent, { recursive: true })
  const dir = await claimRunDir(parent, run.record)
  await Promise.all([
    writeFile(join(dir, RUN_FILES.record), toJson(run.record)),
    writeFile(join(dir, RUN_FILES.activation), toJson(run.activation)),
    writeFile(join(dir, RUN_FILES.transcript), run.transcript),
    writeFile(join(dir, RUN_FILES.stderr), run.stderr),
    writeFile(join(dir, RUN_FILES.diff), run.diff),
  ])
  return dir
}
