import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { z } from 'zod'

import { EvalsError } from './evals-error.ts'
import { VERDICT_FILE } from './grader-input.ts'
import type { ExecResult } from './exec.ts'
import type { Effort, Harness } from './harness.ts'
import { type AgentContext, type AgentOutcome, runAgent } from './run-agent.ts'
import { initRepo } from './worktree.ts'

/** Which change a grader found better. */
export type Choice = 'A' | 'B' | 'tie'

/** Which change the grader found better, or null when it gave no readable verdict. */
export type Better = Choice | null

/**
 * Why a judgement has no verdict: `failed` when the grader failed to give one (it exited
 * non-zero, timed out, couldn't start or wrote none), `malformed` when it finished and wrote one
 * that can't be read.
 */
export type Unreadable = 'failed' | 'malformed'

/** One pairwise verdict, or why there is none. */
export type Verdict =
  | { readonly better: Choice; readonly reason: string }
  | {
      readonly better: null
      readonly unreadable: Unreadable
      /** The cause: for a failed grader, its exit code and the tail of its output. */
      readonly reason: string
    }

/** What a grader answered, or why there is no answer. */
export type Answer<T> =
  | {
      readonly value: T
      /** The harness's estimate of the session's cost in US dollars, or null when it gives none. */
      readonly costUsd: number | null
    }
  | { readonly value: null; readonly unreadable: Unreadable; readonly reason: string }

/** What judging reaches outside itself: an agent's context, and how long a grader may run. */
export interface JudgeContext extends AgentContext {
  /** How long a grader may run before it is killed and its judgement failed. */
  readonly graderTimeoutMs: number
}

/** The reasoning effort every grader judges at. */
export const GRADER_EFFORT: Effort = 'medium'

/** How much of each of a failed grader's output streams its judgement keeps. */
const OUTPUT_TAIL_CHARS = 500

/** How much of a malformed verdict its judgement keeps. */
const VERDICT_HEAD_CHARS = 200

const VERDICT_SCHEMA = z.object({ better: z.enum(['A', 'B', 'tie']), reason: z.string() })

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
 * grader can write stray text before its JSON (a mis-quoted `printf` left `%s`).
 *
 * @param text - The verdict file's text.
 * @param schema - What the answer must be.
 * @returns The answer when one parses.
 */
function findAnswer<T>(text: string, schema: z.ZodType<T>): z.ZodSafeParseResult<T> {
  const whole = schema.safeParse(parseJson(text))
  if (whole.success) return whole
  for (let start = text.indexOf('{', 1); start !== -1; start = text.indexOf('{', start + 1)) {
    const tail = schema.safeParse(parseJson(text.slice(start)))
    if (tail.success) return tail
  }
  return whole
}

/**
 * Reads the answer a grader left: readable when it parses, whatever the exit code; failed when
 * the grader exited non-zero or wrote none; otherwise malformed.
 *
 * @param text - The verdict file's text, or undefined when the grader wrote none.
 * @param schema - What the answer must be.
 * @param outcome - The grader's session.
 * @returns The answer.
 */
function readAnswer<T>(
  text: string | undefined,
  schema: z.ZodType<T>,
  outcome: AgentOutcome,
): Answer<T> {
  const parsed = findAnswer(text ?? '', schema)
  if (parsed.success) return { value: parsed.data, costUsd: outcome.transcript.costUsd }
  const { exitCode } = outcome.result
  if (text === undefined || exitCode !== 0) {
    const seconds = Math.round(outcome.durationMs / 1000)
    const wrote = text === undefined ? 'no verdict' : 'an unreadable verdict'
    return {
      value: null,
      unreadable: 'failed',
      reason: `grader exited ${exitCode} after ${seconds} s and wrote ${wrote}; ${outputTails(outcome.result)}`,
    }
  }
  return {
    value: null,
    unreadable: 'malformed',
    reason: `unreadable verdict: ${JSON.stringify(text.slice(0, VERDICT_HEAD_CHARS))}`,
  }
}

/**
 * Asks a grader one question: it runs headlessly on its standard tier, at
 * {@link GRADER_EFFORT}, with no skills or instructions, in an empty repo, and writes its
 * answer there, to {@link VERDICT_FILE}. The harness's skills listing is skipped: it guards a run against skills its
 * condition lacks before an agent is paid for, and a grader's empty repo holds none, so it
 * would only add a CLI start and its timeout to every judgement.
 *
 * @param input - The grader's whole input.
 * @param schema - What its answer must be.
 * @param grader - The grader's harness.
 * @param context - Commands, clock, parent environment and the grader's timeout.
 * @returns The answer; a grader that fails, hangs, can't start or writes nonsense gives none,
 *   with the reason.
 * @throws EvalsError `no-credential` when the parent has no credential for the grader.
 */
export async function askGrader<T>(
  input: string,
  schema: z.ZodType<T>,
  grader: Harness,
  context: JudgeContext,
): Promise<Answer<T>> {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'evals-judge-')))
  try {
    const cwd = join(work, 'review')
    await mkdir(cwd)
    // Codex refuses to run outside a git repo.
    await initRepo(cwd, context.exec)
    const outcome = await runAgent(
      {
        harness: grader,
        condition: {
          name: 'grader',
          skillsDir: join(work, 'skills'),
          skills: [],
          words: 0,
          instructions: '',
          revisions: {},
        },
        request: { prompt: input, model: grader.models.standard, effort: GRADER_EFFORT },
        cwd,
        bin: undefined,
        homeDir: join(work, 'home'),
        timeoutMs: context.graderTimeoutMs,
        listSkillsFirst: false,
        sealing: undefined,
      },
      context,
    )
    const text = await readFile(join(cwd, VERDICT_FILE), 'utf8').catch(() => undefined)
    return readAnswer(text, schema, outcome)
  } catch (error) {
    if (!(error instanceof EvalsError) || error.reason !== 'command-failed') throw error
    return {
      value: null,
      unreadable: 'failed',
      reason: `grader could not start: ${error.message}`,
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/**
 * Asks a grader for one pairwise verdict.
 *
 * @param input - The grader's whole input, from `graderInput`.
 * @param grader - The grader's harness.
 * @param context - Commands, clock, parent environment and the grader's timeout.
 * @returns The verdict; a grader that gives no answer gives an unreadable one saying why.
 * @throws EvalsError `no-credential` when the parent has no credential for the grader.
 */
export async function judge(
  input: string,
  grader: Harness,
  context: JudgeContext,
): Promise<Verdict> {
  const answer = await askGrader(input, VERDICT_SCHEMA, grader, context)
  if (answer.value !== null) return answer.value
  const { unreadable, reason } = answer
  return { better: null, unreadable, reason }
}
