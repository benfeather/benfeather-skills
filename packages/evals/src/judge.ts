import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { z } from 'zod'

import { VERDICT_FILE } from './grader-input.ts'
import type { Harness } from './harness.ts'
import { type AgentContext, runAgent } from './run-agent.ts'
import { initRepo } from './worktree.ts'

/** Which change the grader found better, or null when its verdict was unreadable. */
export type Better = 'A' | 'B' | 'tie' | null

/** One pairwise verdict. */
export interface Verdict {
  readonly better: Better
  /** The grader's reason, or why its verdict could not be read. */
  readonly reason: string
}

const VERDICT_SCHEMA = z.object({ better: z.enum(['A', 'B', 'tie']), reason: z.string() })

/**
 * Reads the verdict the grader wrote.
 *
 * @param text - The verdict file's text; empty when the grader wrote none.
 * @returns The verdict, or a null one saying why it could not be read.
 */
function parseVerdict(text: string): Verdict {
  try {
    return VERDICT_SCHEMA.parse(JSON.parse(text))
  } catch {
    return { better: null, reason: `unreadable verdict: ${JSON.stringify(text.slice(0, 200))}` }
  }
}

/**
 * Asks a grader for one pairwise verdict: it runs headlessly on its standard tier with no
 * skills or instructions, in an empty repo, and writes its verdict there.
 *
 * @param input - The grader's whole input, from `graderInput`.
 * @param grader - The grader's harness.
 * @param context - Commands, clock and parent environment.
 * @returns The verdict; a grader that fails or writes nonsense gives a null one.
 * @throws EvalsError `no-credential` when the parent has no credential for the grader.
 */
export async function judge(
  input: string,
  grader: Harness,
  context: AgentContext,
): Promise<Verdict> {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'evals-judge-')))
  try {
    const cwd = join(work, 'review')
    await mkdir(cwd)
    // Codex refuses to run outside a git repo.
    await initRepo(cwd, context.exec)
    await runAgent(
      {
        harness: grader,
        condition: {
          name: 'grader',
          skillsDir: join(work, 'skills'),
          skills: [],
          instructions: '',
          revisions: {},
        },
        request: { prompt: input, model: grader.models.standard, effort: 'medium' },
        cwd,
        bin: undefined,
        homeDir: join(work, 'home'),
      },
      context,
    )
    return parseVerdict(await readFile(join(cwd, VERDICT_FILE), 'utf8').catch(() => ''))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
