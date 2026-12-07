import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

import { z } from 'zod'

import { EvalsError } from './evals-error.ts'
import { KEEP_RULE_SCHEMA, type KeepRule } from './keep-rule.ts'

/** A command run in the worktree after the agent finishes; exit 0 passes. */
export interface Check {
  readonly name: string
  readonly run: string
}

/** A task replayed in a repo: where to start, what to ask, and how to check the result. */
export interface Fixture {
  /** The fixture folder's name. */
  readonly name: string
  /** Anything `git clone` accepts: a repo folder or a bundle, as an absolute path. */
  readonly repo: string
  /** The commit the run starts from. */
  readonly commit: string
  /** The prompt the agent gets, verbatim. */
  readonly prompt: string
  readonly checks: readonly Check[]
  /** What the grader judges by, verbatim; fixed before the first run. */
  readonly rubric: string
  /** How the scorecard decides keep or cut; fixed before the first run. */
  readonly keep: KeepRule
}

const SCHEMA = z.strictObject({
  repo: z.string().min(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/u, 'a full commit id'),
  checks: z.array(z.strictObject({ name: z.string().min(1), run: z.string().min(1) })),
  keep: KEEP_RULE_SCHEMA,
})

/**
 * Reads a fixture folder: `fixture.json` (repo, commit, checks, keep rule), `prompt.md` and
 * `rubric.md`.
 * The repo path is resolved against the folder.
 *
 * @param dir - The fixture folder.
 * @returns The fixture.
 * @throws EvalsError `bad-fixture` when a file is missing or `fixture.json` is invalid.
 */
export async function loadFixture(dir: string): Promise<Fixture> {
  try {
    const [json, prompt, rubric] = await Promise.all([
      readFile(join(dir, 'fixture.json'), 'utf8'),
      readFile(join(dir, 'prompt.md'), 'utf8'),
      readFile(join(dir, 'rubric.md'), 'utf8'),
    ])
    const { repo, commit, checks, keep } = SCHEMA.parse(JSON.parse(json))
    return { name: basename(dir), repo: resolve(dir, repo), commit, prompt, checks, rubric, keep }
  } catch (error) {
    throw new EvalsError('bad-fixture', `${dir} is not a valid fixture`, { cause: error })
  }
}
