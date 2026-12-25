import { createHash } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'

import { z } from 'zod'

import { GRADER_EFFORT } from './judge.ts'
import { parseJsonLines } from './transcript.ts'

/** The file of every why a fixture's scorecards asked for, beside its judgement log. */
export const WHY_LOG_FILE = 'whys.jsonl'

const LINE_SCHEMA = z.object({ did: z.string(), judgements: z.number() })

const SUMMARY_SCHEMA = z.object({
  lines: z.array(LINE_SCHEMA),
  costUsd: z.number().nullable(),
})

/** A thing the preferred side did that the other did not, and how many judgements gave it. */
export type WhyLine = Readonly<z.infer<typeof LINE_SCHEMA>>

/** A grader's summary of a pair's reasons, and what asking for it cost in US dollars, if known. */
export interface WhySummary {
  readonly lines: readonly WhyLine[]
  readonly costUsd: number | null
}

const ENTRY_SCHEMA = z.object({
  grader: z.string(),
  effort: z.literal(GRADER_EFFORT),
  inputDigest: z.string(),
  summary: SUMMARY_SCHEMA,
})

/**
 * Digests a grader's input, as the log records it.
 *
 * @param input - The input.
 * @returns Its SHA-256, in hex.
 */
function digestOf(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}

/**
 * Finds a summary the log already holds. The input holds every reason it sums up, so a pair
 * judged anew, or by another rubric, finds none.
 *
 * @param file - The log's file; a missing one holds nothing.
 * @param grader - The grader's label.
 * @param input - The grader's whole input.
 * @returns The summary, or undefined.
 */
export async function recallWhy(
  file: string,
  grader: string,
  input: string,
): Promise<WhySummary | undefined> {
  const inputDigest = digestOf(input)
  return parseJsonLines(await readFile(file, 'utf8').catch(() => ''))
    .map((line) => ENTRY_SCHEMA.safeParse(line).data)
    .find((entry) => entry?.grader === grader && entry.inputDigest === inputDigest)?.summary
}

/**
 * Appends a summary to the log.
 *
 * @param file - The log's file.
 * @param grader - The grader's label.
 * @param input - The grader's whole input.
 * @param summary - What it answered.
 */
export async function recordWhy(
  file: string,
  grader: string,
  input: string,
  summary: WhySummary,
): Promise<void> {
  const entry = { grader, effort: GRADER_EFFORT, inputDigest: digestOf(input), summary }
  await appendFile(file, `${JSON.stringify(entry)}\n`)
}
