import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'

import { z } from 'zod'

import { EvalsError } from './evals-error.ts'
import { KEEP_RULE_SCHEMA, type KeepRule } from './keep-rule.ts'

/** The fixture's folders, by role. */
const FIXTURE_DIRS = {
  /** Stub tools put first on the agent's `PATH`, such as a fake `gh`. */
  bin: 'bin',
  /** Scripts the checks run, fixed with the checks before the first run. */
  checks: 'checks',
} as const

/** A command run in the worktree after the agent finishes; exit 0 passes. */
export interface Check {
  readonly name: string
  readonly run: string
}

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
  /** A SHA-256 hex digest of each file in the checks folder, by path relative to it. */
  readonly checkFiles: Readonly<Record<string, string>>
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
 * Tells whether a path is a folder.
 *
 * @param path - The path.
 * @returns True for a folder; false for anything else or nothing.
 */
function isDir(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  )
}

/**
 * Digests every file under a folder, at any depth.
 *
 * @param dir - The folder; a missing one holds no files.
 * @returns Each file's SHA-256 hex digest, by path relative to the folder, in path order.
 */
async function digestFiles(dir: string): Promise<Record<string, string>> {
  if (!(await isDir(dir))) return {}
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted()
  const digests = await Promise.all(
    files.map(async (file) => {
      const digest = createHash('sha256')
        .update(await readFile(join(dir, file)))
        .digest('hex')
      return [file, digest] as const
    }),
  )
  return Object.fromEntries(digests)
}

/**
 * Reads a fixture folder: `fixture.json` (repo, commit, checks, keep rule), `prompt.md`,
 * `rubric.md`, and the optional `bin/` and `checks/` folders.
 * The repo path is resolved against the folder.
 *
 * @param dir - The fixture folder.
 * @returns The fixture.
 * @throws EvalsError `bad-fixture` when a file is missing or `fixture.json` is invalid.
 */
export async function loadFixture(dir: string): Promise<Fixture> {
  const root = resolve(dir)
  try {
    const [json, prompt, rubric, hasBin, checkFiles] = await Promise.all([
      readFile(join(root, 'fixture.json'), 'utf8'),
      readFile(join(root, 'prompt.md'), 'utf8'),
      readFile(join(root, 'rubric.md'), 'utf8'),
      isDir(join(root, FIXTURE_DIRS.bin)),
      digestFiles(join(root, FIXTURE_DIRS.checks)),
    ])
    const { repo, commit, checks, keep } = SCHEMA.parse(JSON.parse(json))
    return {
      name: basename(root),
      dir: root,
      repo: resolve(root, repo),
      commit,
      prompt,
      bin: hasBin ? join(root, FIXTURE_DIRS.bin) : undefined,
      checks,
      checkFiles,
      rubric,
      keep,
    }
  } catch (error) {
    throw new EvalsError('bad-fixture', `${dir} is not a valid fixture`, { cause: error })
  }
}
