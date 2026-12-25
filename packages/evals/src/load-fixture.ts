import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { z } from 'zod'

import { BEHAVIOUR_COUNTS_SCHEMA, type BehaviourCount } from './behaviour-count.ts'
import { digestFiles, isDir } from './check-files.ts'
import { EvalsError } from './evals-error.ts'
import type { Exec } from './exec.ts'
import { KEEP_RULE_SCHEMA, type KeepRule } from './keep-rule.ts'

/** The fixture's folders, by role. */
const FIXTURE_DIRS = {
  /** Stub tools put first on the agent's `PATH`, such as a fake `gh`. */
  bin: 'bin',
  /** Scripts the checks run, fixed with the checks before the first run. */
  checks: 'checks',
} as const

/** A command run in the worktree after the agent finishes; exit 0 passes. */
export interface CommandCheck {
  readonly name: string
  readonly run: string
}

/** Yes-or-no questions a grader is asked about a text the agent left; a yes to each passes. */
export interface AskedCheck {
  readonly name: string
  /** The text's file in the worktree, or a glob pattern for several, read as one. */
  readonly of: string
  readonly ask: readonly string[]
}

/** How one thing about a run's outcome is told: by a command, or by asking. */
export type Check = CommandCheck | AskedCheck

/** A task replayed in a repo: where to start, what to ask, and how to check the result. */
export interface Fixture {
  /** The fixture folder's name. */
  readonly name: string
  /** The fixture folder, as an absolute path; checks see it, the agent never does. */
  readonly dir: string
  /** Anything `git clone` accepts: a repo folder or a bundle, as an absolute path. */
  readonly repo: string
  /** The commit the run starts from. */
  readonly commit: string
  /** The prompt the agent gets, verbatim. */
  readonly prompt: string
  /** The fixture's stub tools folder, or undefined when it ships none. */
  readonly bin: string | undefined
  readonly checks: readonly Check[]
  /** A SHA-256 hex digest of each file in the checks folder that git doesn't ignore, by path relative to it. */
  readonly checkFiles: Readonly<Record<string, string>>
  /** The behaviours counted in each run, apart from its score; often none. */
  readonly counts: readonly BehaviourCount[]
  /** What the grader judges by, verbatim; fixed before the first run. */
  readonly rubric: string
  /** Whether the grader is shown each run's final reply and commands beside its diff; fixed before the first run. */
  readonly graderSeesRun: boolean
  /** How the scorecard decides keep or cut; fixed before the first run. */
  readonly keep: KeepRule
}

const SCHEMA = z.strictObject({
  repo: z.string().min(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/u, 'a full commit id'),
  checks: z.array(
    z.union([
      z.strictObject({ name: z.string().min(1), run: z.string().min(1) }),
      z.strictObject({
        name: z.string().min(1),
        of: z.string().min(1),
        ask: z.array(z.string().min(1)).min(1),
      }),
    ]),
  ),
  counts: BEHAVIOUR_COUNTS_SCHEMA.default([]),
  keep: KEEP_RULE_SCHEMA,
  graderSeesRun: z.boolean().default(false),
})

/**
 * Reads a fixture folder: `fixture.json` (repo, commit, checks, behaviour counts, keep rule, whether the
 * grader sees the runs), `prompt.md`, `rubric.md`, and the optional `bin/` and `checks/` folders.
 * The repo path is resolved against the folder.
 *
 * @param dir - The fixture folder.
 * @param exec - Runs git, to leave out the files it ignores in the checks folder.
 * @returns The fixture.
 * @throws EvalsError `bad-fixture` when a file is missing or `fixture.json` is invalid.
 */
export async function loadFixture(dir: string, exec: Exec): Promise<Fixture> {
  const root = resolve(dir)
  try {
    const [json, prompt, rubric, hasBin, checkFiles] = await Promise.all([
      readFile(join(root, 'fixture.json'), 'utf8'),
      readFile(join(root, 'prompt.md'), 'utf8'),
      readFile(join(root, 'rubric.md'), 'utf8'),
      isDir(join(root, FIXTURE_DIRS.bin)),
      digestFiles(join(root, FIXTURE_DIRS.checks), exec),
    ])
    const { repo, commit, checks, counts, keep, graderSeesRun } = SCHEMA.parse(JSON.parse(json))
    return {
      name: basename(root),
      dir: root,
      repo: resolve(root, repo),
      commit,
      prompt,
      bin: hasBin ? join(root, FIXTURE_DIRS.bin) : undefined,
      checks,
      checkFiles,
      counts,
      rubric,
      graderSeesRun,
      keep,
    }
  } catch (error) {
    throw new EvalsError('bad-fixture', `${dir} is not a valid fixture`, { cause: error })
  }
}

/**
 * Refuses a fixture whose check scripts were edited since it was read, as during a long run:
 * what they find would be recorded under a registration they don't have.
 *
 * @param fixture - The fixture as it was read.
 * @param exec - Runs git.
 * @throws EvalsError `not-registered` when they were.
 */
export async function assertScriptsUnchanged(fixture: Fixture, exec: Exec): Promise<void> {
  const now = await digestFiles(join(fixture.dir, FIXTURE_DIRS.checks), exec)
  if (!isDeepStrictEqual(now, fixture.checkFiles)) {
    throw new EvalsError(
      'not-registered',
      `${fixture.name}'s check scripts changed since the fixture was read, so its checks did not run`,
    )
  }
}
