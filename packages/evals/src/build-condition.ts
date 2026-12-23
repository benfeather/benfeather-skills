import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, posix, resolve } from 'node:path'

import { z } from 'zod'

import {
  CONDITIONS_DIR,
  type ConditionsConfig,
  loadConditionsConfig,
  NAME,
  type SkillSource,
} from './conditions-config.ts'
import { EvalsError } from './evals-error.ts'
import { type Exec, spawnExec } from './exec.ts'
import { git } from './git.ts'
import { type Condition, loadCondition } from './load-condition.ts'

/** The conditions every skill is judged against: no skills, the pinned third-party skills, and ours. */
export const BUILT_CONDITIONS = ['none', 'upstream', 'ours'] as const

/** One of {@link BUILT_CONDITIONS}. */
export type BuiltCondition = (typeof BUILT_CONDITIONS)[number]

/** Which build of our skills `ours` is, so one cohort can hold several. */
export interface OursBuild {
  /**
   * The skills folder `ours` is built from, inside a git repo and relative to the context's
   * `cwd`. Defaults to `skills/` at the root of the repo holding `cwd`.
   */
  readonly skills?: string | undefined
  /** The commit of that repo to build from, as git names one. Defaults to HEAD. */
  readonly commit?: string | undefined
  /** The name the condition runs and is graded under, such as `current`. Defaults to `ours`. */
  readonly as?: string | undefined
}

/** Which condition to build, where, and any skills to plant in it. */
export interface BuildRequest extends OursBuild {
  readonly name: BuiltCondition
  /** Skill folders added as they are, unprefixed, such as the canary. */
  readonly plant: readonly string[]
  /** A line added to the shared instructions, standing in for what a user would type first. */
  readonly instruct?: string | undefined
  /** An empty or missing folder to build the condition in. */
  readonly dir: string
}

/** What a build reads: the config, git, and the folder it is run in. */
export interface BuildContext {
  readonly exec: Exec
  readonly config: ConditionsConfig
  /** The folder relative paths resolve against, and whose repo `ours` defaults to. */
  readonly cwd: string
}

/** The folder `ours` is built from when the caller names none, at its repo's root. */
const DEFAULT_SKILLS = 'skills'

/** The part of a plugin manifest that lists its skill folders. */
const PLUGIN = z.object({ skills: z.array(z.string()) })

/**
 * Finds the root of the git repo holding a folder.
 *
 * @param exec - Runs commands.
 * @param folder - The folder.
 * @returns The repo's root.
 * @throws EvalsError `command-failed` when the folder is missing or outside any repo.
 */
async function repoRootOf(exec: Exec, folder: string): Promise<string> {
  return (await git(exec, ['-C', folder, 'rev-parse', '--show-toplevel'])).trim()
}

/**
 * Resolves the commit `ours` is built from. HEAD is refused while the skills folder has
 * uncommitted changes, so the recorded commit is what ran.
 *
 * @param folder - The skills folder, with its repo and its path there.
 * @param commit - The commit to build from, or undefined for HEAD.
 * @param exec - Runs commands.
 * @returns The full commit id.
 * @throws EvalsError `bad-condition` when HEAD is built with uncommitted or untracked changes,
 *   `command-failed` when the repo has no such commit.
 */
async function commitOf(
  folder: { readonly repo: string; readonly dir: string },
  commit: string | undefined,
  exec: Exec,
): Promise<string> {
  const { repo, dir } = folder
  if (commit === undefined) {
    const dirty = await git(exec, ['-C', repo, 'status', '--porcelain', '--', dir])
    if (dirty !== '') {
      throw new EvalsError(
        'bad-condition',
        `commit the changes to ${join(repo, dir)} before building ours:\n${dirty}`,
      )
    }
  }
  const revision = `${commit ?? 'HEAD'}^{commit}`
  return (
    await git(exec, ['-C', repo, 'rev-parse', '--verify', '--end-of-options', revision])
  ).trim()
}

/**
 * Resolves `ours` to a commit of the repo holding its skills folder.
 *
 * @param build - The skills folder and commit, each defaulted when undefined.
 * @param context - The config, git and the folder it is run in.
 * @returns The source.
 * @throws EvalsError `bad-condition` when HEAD is built and the skills folder has uncommitted
 *   changes, `command-failed` when the folder is missing or outside any repo, or the commit is.
 */
async function oursSource(build: OursBuild, context: BuildContext): Promise<SkillSource> {
  const { exec, cwd, config } = context
  const folder =
    build.skills === undefined
      ? join(await repoRootOf(exec, cwd), DEFAULT_SKILLS)
      : resolve(cwd, build.skills)
  const repo = await repoRootOf(exec, folder)
  const prefix = await git(exec, ['-C', folder, 'rev-parse', '--show-prefix'])
  const dir = prefix.trim().replace(/\/$/u, '')
  const commit = await commitOf({ repo, dir }, build.commit, exec)
  return { name: config.ours.name, repo, commit, skills: { dir } }
}

/**
 * Names the condition: `ours` under the name it is given, any other under its own.
 *
 * @param request - The condition, and the name `ours` is given.
 * @returns The name, before any planted skills.
 * @throws EvalsError `bad-condition` when the name isn't lowercase letters, digits and hyphens, or
 *   is a built condition's, or when a condition other than `ours` is given a name or a commit.
 */
function nameOf(request: Pick<BuildRequest, 'name' | 'as' | 'commit'>): string {
  const { name, as, commit } = request
  if (name !== 'ours') {
    assertPlain(name, { as, commit })
    return name
  }
  if (as === undefined) return name
  if (!NAME.safeParse(as).success || BUILT_CONDITIONS.some((built) => built === as)) {
    throw new EvalsError(
      'bad-condition',
      `ours can't be named ${as}: use lowercase letters, digits and hyphens, and none of ${BUILT_CONDITIONS.join(', ')}`,
    )
  }
  return as
}

/**
 * Refuses a name or commit for a condition that isn't built from our skills.
 *
 * @param condition - The condition, for the message.
 * @param build - The name and commit it was given.
 * @throws EvalsError `bad-condition` when it was given either.
 */
function assertPlain(condition: string, build: Pick<OursBuild, 'as' | 'commit'>): void {
  if (build.as !== undefined || build.commit !== undefined) {
    throw new EvalsError('bad-condition', `only ours takes a name or a commit, not ${condition}`)
  }
}

/**
 * Lists the condition's sources.
 *
 * @param request - The condition, and which build of our skills `ours` is.
 * @param context - The config, git and the folder it is run in.
 * @returns Its sources, pinned.
 */
async function sourcesOf(
  request: BuildRequest,
  context: BuildContext,
): Promise<readonly SkillSource[]> {
  if (request.name === 'none') return []
  if (request.name === 'upstream') return context.config.upstream
  return [await oursSource(request, context)]
}

/**
 * Lists a source's skill folders at its commit, as repo paths.
 *
 * @param gitDir - A repo holding the commit.
 * @param source - The source.
 * @param exec - Runs commands.
 * @returns The folders.
 * @throws EvalsError `bad-condition` when the source's folder holds none at that commit.
 */
async function skillPaths(gitDir: string, source: SkillSource, exec: Exec): Promise<string[]> {
  const { commit, skills } = source
  if ('plugin' in skills) {
    const manifest = await git(exec, ['--git-dir', gitDir, 'show', `${commit}:${skills.plugin}`])
    return PLUGIN.parse(JSON.parse(manifest)).skills.map((path) => posix.normalize(path))
  }
  const listing = await git(exec, [
    '--git-dir',
    gitDir,
    'ls-tree',
    '-d',
    '--name-only',
    commit,
    `${skills.dir}/`,
  ])
  const paths = listing.split('\n').filter((path) => path !== '')
  if (paths.length === 0) {
    throw new EvalsError(
      'bad-condition',
      `${source.repo} has no skills in ${skills.dir} at ${commit}`,
    )
  }
  return paths
}

/**
 * Leaves out the skill folders a source excludes.
 *
 * @param paths - The source's skill folders, as repo paths.
 * @param source - The source.
 * @returns The folders it keeps.
 * @throws EvalsError `bad-condition` when it excludes a skill it doesn't have.
 */
function withoutExcluded(paths: readonly string[], source: SkillSource): string[] {
  const excluded = Object.keys(source.exclude ?? {})
  const names = new Set(paths.map((path) => posix.basename(path)))
  const unknown = excluded.filter((name) => !names.has(name))
  if (unknown.length > 0) {
    throw new EvalsError(
      'bad-condition',
      `${source.name} excludes skills it doesn’t have at ${source.commit}: ${unknown.join(', ')}`,
    )
  }
  return paths.filter((path) => !excluded.includes(posix.basename(path)))
}

/**
 * Gives a SKILL.md's frontmatter the namespaced name.
 *
 * @param text - The SKILL.md.
 * @param name - The name it gets.
 * @returns The text with its frontmatter `name` replaced.
 */
function withName(text: string, name: string): string {
  return text.replace(/^(---\n(?:(?!---\n).*\n)*?)name:.*/u, `$1name: ${JSON.stringify(name)}`)
}

/**
 * Fetches a source at its commit and copies its skills into the condition as `<source>:<skill>`.
 *
 * @param source - The source.
 * @param scratch - A missing folder to fetch into.
 * @param skillsDir - The condition's skills folder.
 * @param exec - Runs commands.
 */
async function addSource(
  source: SkillSource,
  scratch: string,
  skillsDir: string,
  exec: Exec,
): Promise<void> {
  const gitDir = join(scratch, 'repo.git')
  const tree = join(scratch, 'tree')
  await mkdir(tree, { recursive: true })
  await git(exec, ['init', '--quiet', '--bare', gitDir])
  await git(exec, [
    '--git-dir',
    gitDir,
    'fetch',
    '--quiet',
    '--depth',
    '1',
    source.repo,
    source.commit,
  ])
  const paths = withoutExcluded(await skillPaths(gitDir, source, exec), source)
  await git(exec, [
    '--git-dir',
    gitDir,
    '--work-tree',
    tree,
    'checkout',
    source.commit,
    '--',
    ...paths,
  ])
  await Promise.all(
    paths.map(async (path) => {
      const name = `${source.name}:${posix.basename(path)}`
      const target = join(skillsDir, name)
      await rename(join(tree, path), target)
      const skillFile = join(target, 'SKILL.md')
      await writeFile(skillFile, withName(await readFile(skillFile, 'utf8'), name))
    }),
  )
}

/**
 * Builds a condition folder from its pinned sources: each source's skills but those it excludes,
 * namespaced `<source>:<skill>`, the planted skills as they are, and the shared instructions
 * with the line the request adds. `ours` is its skills folder at a commit of its repo, HEAD by default. Every condition built from the same config and commits is the same.
 *
 * @param request - The condition, the skills to plant, the folder, and which build `ours` is.
 * @param context - The config, git and the folder it is run in.
 * @returns The condition, named `<name>+<planted>…` (`ours` under the name it is given), with the commit of each source it used.
 * @throws EvalsError `bad-condition` when `ours` has uncommitted skills or a name it can't take, a
 *   source has no skills or excludes one it doesn't have, or another condition is given a name or
 *   commit; `command-failed` when a fetch fails.
 */
export async function buildCondition(
  request: BuildRequest,
  context: BuildContext,
): Promise<Condition> {
  const { plant, dir, instruct } = request
  const name = nameOf(request)
  const sources = await sourcesOf(request, context)
  const skillsDir = join(dir, 'skills')
  const scratch = join(dir, 'sources')
  await mkdir(skillsDir, { recursive: true })
  await Promise.all(
    sources.map((source) => addSource(source, join(scratch, source.name), skillsDir, context.exec)),
  )
  await rm(scratch, { recursive: true, force: true })
  await Promise.all(
    plant.map((skill) =>
      cp(skill, join(skillsDir, basename(skill)), {
        recursive: true,
        force: false,
        errorOnExist: true,
      }),
    ),
  )
  const { instructions } = context.config
  await writeFile(
    join(dir, 'AGENTS.md'),
    instruct === undefined ? instructions : `${instructions}\n${instruct}\n`,
  )
  const condition = await loadCondition(dir)
  return {
    ...condition,
    name: [name, ...plant.map((skill) => basename(skill))].join('+'),
    revisions: Object.fromEntries(sources.map((source) => [source.name, source.commit])),
  }
}

/** A condition as the command line names it: built, with skills to plant, or a condition folder. */
export interface ConditionChoice extends OursBuild {
  /** One of {@link BUILT_CONDITIONS}, or a condition folder. */
  readonly condition: string
  /** Skill folders to plant; only a built condition takes them. */
  readonly plant: readonly string[]
  /** A line added to a built condition's instructions; a condition folder states its own. */
  readonly instruct?: string | undefined
}

/**
 * Builds the chosen condition from the shipped config in a temporary folder, or
 * reads a condition folder, and hands it to `use`. A built condition is deleted afterwards.
 *
 * @param choice - The condition and the skills to plant.
 * @param use - What to do with it.
 * @returns What `use` returns.
 * @throws EvalsError `bad-condition` when a condition folder is given skills to plant, a line, a
 *   name or a commit, or the build fails.
 */
export async function withCondition<T>(
  choice: ConditionChoice,
  use: (condition: Condition) => Promise<T>,
): Promise<T> {
  const { condition, plant, instruct, ...build } = choice
  const name = BUILT_CONDITIONS.find((built) => built === condition)
  if (name === undefined) {
    if (plant.length > 0) {
      throw new EvalsError(
        'bad-condition',
        `only ${BUILT_CONDITIONS.join(', ')} take planted skills, not ${condition}`,
      )
    }
    if (instruct !== undefined) {
      throw new EvalsError(
        'bad-condition',
        `${condition} states its own instructions, in its AGENTS.md`,
      )
    }
    assertPlain(condition, build)
    return use(await loadCondition(condition))
  }
  const dir = await mkdtemp(join(tmpdir(), 'evals-condition-'))
  try {
    const config = await loadConditionsConfig(CONDITIONS_DIR)
    const context = { exec: spawnExec, config, cwd: process.cwd() }
    return await use(await buildCondition({ name, plant, instruct, dir, ...build }, context))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
