import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { z } from 'zod'

import { EvalsError } from './evals-error.ts'
import {
  type Answer,
  type GraderUsage,
  neverStarted,
  readAnswer,
  type Unreadable,
  usageOf,
} from './grader-answer.ts'
import { VERDICT_FILE } from './grader-input.ts'
import type { Effort, Harness } from './harness.ts'
import { type AgentContext, runAgent } from './run-agent.ts'
import { initRepo } from './worktree.ts'

/** Which change a grader found better. */
export type Choice = 'A' | 'B' | 'tie'

/** Which change the grader found better, or null when it gave no readable verdict. */
export type Better = Choice | null

/** One pairwise verdict, or why there is none. */
export type Verdict =
  | { readonly better: Choice; readonly reason: string }
  | {
      readonly better: null
      readonly unreadable: Unreadable
      /** The cause: for a failed grader, its exit code and the tail of its output. */
      readonly reason: string
    }

/** A pairwise verdict, and what asking for it used. */
export interface Judged {
  readonly verdict: Verdict
  readonly usage: GraderUsage
}

/** What judging reaches outside itself: an agent's context, and how long a grader may run. */
export interface JudgeContext extends AgentContext {
  /** How long a grader may run before it is killed and its judgement failed. */
  readonly graderTimeoutMs: number
}

/** The reasoning effort every grader judges at. */
export const GRADER_EFFORT: Effort = 'medium'

const VERDICT_SCHEMA = z.object({ better: z.enum(['A', 'B', 'tie']), reason: z.string() })

/**
 * Asks a grader one question: it runs headlessly on its standard tier, at
 * {@link GRADER_EFFORT}, with no skills or instructions, in an empty repo, and writes its
 * answer there, to {@link VERDICT_FILE}, or gives it as its reply. The harness's skills listing is skipped: it guards a run against skills its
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
    return neverStarted(error.message)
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
 * @returns The verdict and what it used; a grader that gives no answer gives an unreadable
 *   verdict saying why.
 * @throws EvalsError `no-credential` when the parent has no credential for the grader.
 */
export async function judge(
  input: string,
  grader: Harness,
  context: JudgeContext,
): Promise<Judged> {
  const answer = await askGrader(input, VERDICT_SCHEMA, grader, context)
  const usage = usageOf(answer)
  if (answer.value !== null) return { verdict: answer.value, usage }
  const { unreadable, reason } = answer
  return { verdict: { better: null, unreadable, reason }, usage }
}
