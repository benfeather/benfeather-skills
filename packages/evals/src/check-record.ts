import { randomUUID } from 'node:crypto'
import { link, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import type { CountResult } from './behaviour-count.ts'
import type { CheckResult } from './run-checks.ts'
import { RUN_FILES, toJson } from './run-record.ts'

const AMENDMENT_SCHEMA = z.object({
  from: z.string(),
  checks: z.array(z.string()),
  files: z.array(z.string()),
  counts: z.array(z.string()).exactOptional(),
})

const COMMAND_RESULT_SCHEMA = z.object({
  name: z.string(),
  passed: z.boolean(),
  exitCode: z.number(),
})

const ASKED_RESULT_SCHEMA = z.object({
  name: z.string(),
  passed: z.boolean(),
  grader: z.string().nullable(),
  costUsd: z.number().nullable(),
  answers: z.array(z.object({ question: z.string(), yes: z.number(), no: z.number() })),
})

const CHECK_RECORD_SCHEMA = z.array(
  z.object({
    at: z.string(),
    registration: z.string(),
    amendment: AMENDMENT_SCHEMA.nullable(),
    results: z.array(z.union([COMMAND_RESULT_SCHEMA, ASKED_RESULT_SCHEMA])),
    counts: z
      .array(z.object({ name: z.string(), happened: z.boolean().nullable() }))
      .exactOptional(),
  }),
)

/** How the checks and counts a run's results come from differ from those it was registered under. */
export type Amendment = Readonly<{
  /** The run's own registration. */
  from: string
  /** The checks added, dropped, or given another command or question, by name. */
  checks: readonly string[]
  /** The files of the checks folder added, dropped or edited, relative to it. */
  files: readonly string[]
  /** The behaviour counts added, dropped or redefined, by name; absent when none was. */
  counts?: readonly string[]
}>

/** One pass of the fixture's checks, and its behaviour counts, over a run. */
export interface RecordedChecks {
  /** When they ran, ISO 8601. */
  readonly at: string
  /** The registration of the fixture whose checks these were. */
  readonly registration: string
  /** Null when that is the run's own registration. */
  readonly amendment: Amendment | null
  readonly results: readonly CheckResult[]
  /** Whether each counted behaviour happened; absent when the fixture declared none. */
  readonly counts?: readonly CountResult[]
}

/** Every pass of the checks over a run, oldest first: the last one stands, and none is dropped. */
export type CheckRecord = readonly RecordedChecks[]

/**
 * Lets one kind of file error pass.
 *
 * @param error - The error.
 * @param code - The kind to let pass, such as `ENOENT`.
 * @throws The error, when it is of another kind.
 */
function passOver(error: unknown, code: string): void {
  if (!(error instanceof Error && 'code' in error && error.code === code)) throw error
}

/**
 * Reads what a run's checks found.
 *
 * @param dir - The run folder.
 * @returns The record, empty when its checks haven't run.
 * @throws Error when the record is unreadable or malformed.
 */
export async function readCheckRecord(dir: string): Promise<CheckRecord> {
  const text = await readFile(join(dir, RUN_FILES.checks), 'utf8').catch((error: unknown) => {
    passOver(error, 'ENOENT')
    return '[]'
  })
  return CHECK_RECORD_SCHEMA.parse(JSON.parse(text))
}

/**
 * Puts a whole record in place at once, so a reader never sees half of one.
 *
 * @param dir - The run folder.
 * @param record - The record.
 * @param place - Moves the written file to its name.
 */
async function put(
  dir: string,
  record: CheckRecord,
  place: (written: string, file: string) => Promise<void>,
): Promise<void> {
  const written = join(dir, `.${randomUUID()}.tmp`)
  await writeFile(written, toJson(record))
  try {
    await place(written, join(dir, RUN_FILES.checks))
  } finally {
    await rm(written, { force: true })
  }
}

/**
 * Records a run's first pass of checks, unless another process recorded one meanwhile.
 *
 * @param dir - The run folder.
 * @param first - The pass.
 */
export async function recordFirstChecks(dir: string, first: RecordedChecks): Promise<void> {
  await put(dir, [first], async (written, file) => {
    await link(written, file).catch((error: unknown) => {
      passOver(error, 'EEXIST')
    })
  })
}

/**
 * Adds a pass of checks to a run's record, where it stands in place of those before it.
 *
 * @param dir - The run folder.
 * @param record - The run's record so far.
 * @param next - The pass.
 * @returns The record it is now.
 */
export async function recordChecksAgain(
  dir: string,
  record: CheckRecord,
  next: RecordedChecks,
): Promise<CheckRecord> {
  const amended = [...record, next]
  await put(dir, amended, rename)
  return amended
}
