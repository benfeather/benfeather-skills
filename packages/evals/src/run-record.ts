import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Activation } from './activation-log.ts'
import type { Effort, Tier } from './harness.ts'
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
} as const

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
function toJson(value: unknown): string {
  return `${JSON.stringify(value, undefined, 2)}\n`
}

/**
 * Writes a run folder. The folder must not exist yet, so a run never overwrites another.
 *
 * @param dir - The new folder.
 * @param run - What to write.
 */
export async function writeRun(dir: string, run: Run): Promise<void> {
  await mkdir(dir)
  await Promise.all([
    writeFile(join(dir, RUN_FILES.record), toJson(run.record)),
    writeFile(join(dir, RUN_FILES.activation), toJson(run.activation)),
    writeFile(join(dir, RUN_FILES.transcript), run.transcript),
    writeFile(join(dir, RUN_FILES.stderr), run.stderr),
    writeFile(join(dir, RUN_FILES.diff), run.diff),
  ])
}
