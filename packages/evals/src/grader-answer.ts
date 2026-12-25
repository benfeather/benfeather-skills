import type { z } from 'zod'

import type { ExecResult } from './exec.ts'
import { readAccount } from './run-account.ts'
import type { AgentOutcome } from './run-agent.ts'
import { EMPTY_TRANSCRIPT, type Transcript } from './transcript.ts'

/**
 * Why a judgement has no verdict: `failed` when the grader failed to give one (it exited
 * non-zero, timed out, couldn't start, or neither wrote nor replied with one), `malformed` when it
 * finished and wrote one that can't be read.
 */
export type Unreadable = 'failed' | 'malformed'

/**
 * What a grader's session used, as its harness reports it: its turns, tokens and cost in US
 * dollars, null when it gives none. A session cut short reports nothing: no turn, no token.
 */
export type GraderUsage = Pick<Transcript, 'turns' | 'tokens' | 'costUsd'>

/** What a grader answered, or why there is no answer, with what its session used. */
export type Answer<T> = GraderUsage &
  (
    | { readonly value: T }
    | { readonly value: null; readonly unreadable: Unreadable; readonly reason: string }
  )

/** How much of each of a failed grader's output streams its judgement keeps. */
const OUTPUT_TAIL_CHARS = 500

/** How much of a failed grader's reply its judgement keeps. */
const REPLY_HEAD_CHARS = 500

/** How much of a malformed verdict its judgement keeps. */
const VERDICT_HEAD_CHARS = 200

/**
 * The tails of what a failed grader printed: its stdout, where a CLI with a JSON transcript
 * reports its errors, and its stderr, which can hold only a harmless warning.
 *
 * @param result - The grader's process.
 * @returns Each stream that isn't empty: its name and its tail, quoted.
 */
function outputTails(result: ExecResult): string {
  const tails = (['stdout', 'stderr'] as const).flatMap((stream) => {
    const text = result[stream].trim()
    return text === '' ? [] : [`${stream} ${JSON.stringify(text.slice(-OUTPUT_TAIL_CHARS))}`]
  })
  return tails.length === 0 ? 'it printed nothing' : tails.join('; ')
}

/**
 * Parses JSON.
 *
 * @param text - The text.
 * @returns Its value, or undefined when it isn't JSON.
 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * The answer a grader wrote: the whole text, else the outermost object that ends it, since a
 * grader can write stray text before its JSON (a mis-quoted `printf` left `%s`). A reply can
 * hold it in a Markdown code block.
 *
 * @param text - The verdict file's text.
 * @param schema - What the answer must be.
 * @returns The answer when one parses.
 */
function findAnswer<T>(text: string, schema: z.ZodType<T>): z.ZodSafeParseResult<T> {
  const whole = schema.safeParse(parseJson(text))
  if (whole.success) return whole
  const unfenced = text.replace(/\s*```\s*$/u, '')
  for (let start = text.indexOf('{', 1); start !== -1; start = text.indexOf('{', start + 1)) {
    const tail = schema.safeParse(parseJson(unfenced.slice(start)))
    if (tail.success) return tail
  }
  return whole
}

/**
 * Reads what a grader's session used.
 *
 * @param transcript - What its transcript showed.
 * @returns Its usage alone.
 */
export function usageOf(transcript: GraderUsage): GraderUsage {
  const { turns, tokens, costUsd } = transcript
  return { turns, tokens, costUsd }
}

/**
 * Reads the answer a grader left, in its verdict file or, with no file, as its final reply:
 * readable when it parses, whatever the exit code; failed when the grader exited non-zero, or
 * wrote no file and replied with no answer; otherwise malformed.
 *
 * @param text - The verdict file's text, or undefined when the grader wrote none.
 * @param schema - What the answer must be.
 * @param outcome - The grader's session.
 * @returns The answer.
 */
export function readAnswer<T>(
  text: string | undefined,
  schema: z.ZodType<T>,
  outcome: AgentOutcome,
): Answer<T> {
  const { reply } = readAccount(outcome.result.stdout)
  const parsed = findAnswer(text ?? reply ?? '', schema)
  const usage = usageOf(outcome.transcript)
  if (parsed.success) return { ...usage, value: parsed.data }
  const { exitCode } = outcome.result
  if (text === undefined || exitCode !== 0) {
    const seconds = Math.round(outcome.durationMs / 1000)
    const wrote = text === undefined ? 'no verdict' : 'an unreadable verdict'
    const replied =
      reply === null ? '' : `, replying ${JSON.stringify(reply.slice(0, REPLY_HEAD_CHARS))}`
    return {
      ...usage,
      value: null,
      unreadable: 'failed',
      reason: `grader exited ${exitCode} after ${seconds} s and wrote ${wrote}${replied}; ${outputTails(outcome.result)}`,
    }
  }
  return {
    ...usage,
    value: null,
    unreadable: 'malformed',
    reason: `unreadable verdict: ${JSON.stringify(text.slice(0, VERDICT_HEAD_CHARS))}`,
  }
}

/**
 * The answer of a grader that could not start: failed, having used nothing.
 *
 * @param cause - Why it could not.
 * @returns The answer.
 */
export function neverStarted(cause: string): Answer<never> {
  return {
    ...usageOf(EMPTY_TRANSCRIPT),
    value: null,
    unreadable: 'failed',
    reason: `grader could not start: ${cause}`,
  }
}
