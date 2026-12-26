import { createHash } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'

import { z } from 'zod'

import { GRADER_EFFORT, type Judged, type Verdict } from './judge.ts'
import { parseJsonLines } from './transcript.ts'

/** The judgement log's file, beside a fixture's run folders. */
export const JUDGEMENT_LOG_FILE = 'judgements.jsonl'

/** What a judgement was asked: who graded which runs, as changes A and B, on what input. */
export interface JudgementKey {
  /** The grader's harness and model. */
  readonly grader: string
  readonly a: string
  readonly b: string
  /** The grader's whole input. */
  readonly input: string
}

/** Who graded which runs, as changes A and B. */
export type JudgedSides = Omit<JudgementKey, 'input'>

/**
 * Every judgement a fixture's grading has asked for, kept as it is made, so grading that stops
 * resumes where it left off.
 */
export interface JudgementLog {
  /** The log's file. */
  readonly file: string
  /**
   * Finds a verdict to reuse: one recorded under the same registration, for the same key and at
   * the effort graders judge at, that didn't fail. A failed judgement is asked again.
   */
  recall(key: JudgementKey): Verdict | undefined
  /**
   * Tells whether a grader was asked about two runs, as changes A and B, whatever it was shown of
   * them and whether or not it answered. Only registration and effort count as for {@link recall}.
   */
  asked(sides: JudgedSides): boolean
  /** Appends a judgement, failed or not, with the effort it was made at and what it used. */
  record(key: JudgementKey, judged: Judged): Promise<void>
}

const VERDICT_SCHEMA = z.union([
  z.object({ better: z.enum(['A', 'B', 'tie']), reason: z.string() }),
  z.object({
    better: z.null(),
    unreadable: z.enum(['failed', 'malformed']),
    reason: z.string(),
  }),
])

const ENTRY_SCHEMA = z.object({
  registration: z.string(),
  grader: z.string(),
  a: z.string(),
  b: z.string(),
  inputDigest: z.string(),
  // Every judgement recorded before this field existed was made at medium.
  effort: z.string().default('medium'),
  verdict: VERDICT_SCHEMA,
  // Entries from before usage was kept lack it.
  usage: z.object({ costUsd: z.number().nullable() }).optional(),
})

/** A judgement's key as the log records it: its input as a digest. */
type LoggedKey = JudgedSides & { readonly inputDigest: string }

/**
 * Digests a key's input, as the log records it.
 *
 * @param key - The key.
 * @returns The key with its input digested.
 */
function logged(key: JudgementKey): LoggedKey {
  const { grader, a, b, input } = key
  return { grader, a, b, inputDigest: createHash('sha256').update(input).digest('hex') }
}

/**
 * Identifies a judgement.
 *
 * @param key - Its key, as the log records it.
 * @returns A string unique to the key.
 */
function identify(key: LoggedKey): string {
  return JSON.stringify([key.grader, key.a, key.b, key.inputDigest])
}

/**
 * Identifies what a grader was asked about, whatever it was shown.
 *
 * @param sides - The grader and the two runs.
 * @returns A string unique to them.
 */
function identifySides(sides: JudgedSides): string {
  const { grader, a, b } = sides
  return JSON.stringify([grader, a, b])
}

/**
 * Tells whether a judgement failed: its grader gave no answer, so it is asked again.
 *
 * @param verdict - Its verdict.
 * @returns True when it did.
 */
function failed(verdict: Verdict): boolean {
  return verdict.better === null && verdict.unreadable === 'failed'
}

/**
 * Opens a fixture's judgement log, reading what it holds; a missing file holds nothing, and a
 * line cut short by a crash is skipped.
 *
 * @param file - The log's file.
 * @param registration - The fixture's registration digest; entries under any other are ignored.
 * @returns The log.
 */
export async function openJudgementLog(file: string, registration: string): Promise<JudgementLog> {
  const text = await readFile(file, 'utf8').catch(() => '')
  const reusable = new Map<string, Verdict>()
  const asked = new Set<string>()
  for (const line of parseJsonLines(text)) {
    const entry = ENTRY_SCHEMA.safeParse(line)
    if (!entry.success || entry.data.registration !== registration) continue
    const { verdict, effort } = entry.data
    if (effort !== GRADER_EFFORT) continue
    asked.add(identifySides(entry.data))
    if (!failed(verdict)) {
      reusable.set(identify(entry.data), verdict)
    }
  }
  return {
    file,
    recall: (key) => reusable.get(identify(logged(key))),
    asked: (sides) => asked.has(identifySides(sides)),
    record: async (key, judged) => {
      const entry = { registration, ...logged(key), effort: GRADER_EFFORT, ...judged }
      await appendFile(file, `${JSON.stringify(entry)}\n`)
    },
  }
}

/**
 * Lists what one grader's judgements of some pairs cost, every asking counted: a failed one was
 * paid for too.
 *
 * @param file - The log's file.
 * @param grader - The grader's harness and model.
 * @param pairs - The pairs, each run as the change it was shown as.
 * @returns Each asking's cost in dollars, or null when its CLI reported none.
 */
export async function judgementCosts(
  file: string,
  grader: string,
  pairs: readonly Pick<JudgementKey, 'a' | 'b'>[],
): Promise<(number | null)[]> {
  const wanted = new Set(pairs.map(({ a, b }) => JSON.stringify([a, b])))
  return parseJsonLines(await readFile(file, 'utf8')).flatMap((line) => {
    const { success, data } = ENTRY_SCHEMA.safeParse(line)
    if (!success || data.grader !== grader || !wanted.has(JSON.stringify([data.a, data.b])))
      return []
    return [data.usage?.costUsd ?? null]
  })
}

/**
 * Lists what every judgement in a log that got an answer cost, whoever graded it. One that failed
 * is left out: a usage limit refuses it for nothing.
 *
 * @param file - The log's file; a missing one holds nothing.
 * @returns Each one's cost in dollars, or null when its CLI reported none.
 */
export async function answeredCosts(file: string): Promise<(number | null)[]> {
  const text = await readFile(file, 'utf8').catch(() => '')
  return parseJsonLines(text).flatMap((line) => {
    const { success, data } = ENTRY_SCHEMA.safeParse(line)
    return !success || failed(data.verdict) ? [] : [data.usage?.costUsd ?? null]
  })
}
