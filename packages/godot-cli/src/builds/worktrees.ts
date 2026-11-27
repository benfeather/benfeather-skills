import { constants, cpSync, existsSync, mkdirSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { atomicJson, git, ToolError, requireSuccess, run, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { localPath, projectFolder, workspace } from '../core/context.ts'
import { emptyWorktrees } from '../core/environment.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { importProject } from '../engine/godot.ts'
import { adoptJobs } from '../jobs/retention.ts'
import { installPackages } from '../setup/setup.ts'
import { usesLfs } from '../setup/state.ts'

/** A scratch worktree of one commit, and whether an earlier run left it. */
export interface ScratchTree {
  /** The project's folder in the worktree: its root, or the subfolder the project lies in. */
  readonly path: string
  readonly reused: boolean
  readonly sha: string
}

/** Refuses, with WORKTREE_MISMATCH or WORKTREE_DIRTY, an existing scratch worktree unfit for reuse. */
function requireReusable(checkout: string, sha: string): void {
  if (git(checkout, ['rev-parse', 'HEAD']) !== sha)
    throw new ToolError('WORKTREE_MISMATCH', 'Scratch path holds another revision.', {
      path: checkout,
    })
  if (git(checkout, ['status', '--porcelain']) !== '')
    throw new ToolError(
      'WORKTREE_DIRTY',
      'An existing scratch worktree has pending changes; preserve them before reuse.',
      { path: checkout },
    )
}

/**
 * Refuses, with INVALID_ARGUMENT naming the ref and the missing path, a commit that doesn't hold the
 * project at its folder, as one from before the project moved into it.
 */
function requireProject(ws: Workspace, ref: string, sha: string): void {
  const folder = projectFolder(ws)
  const file = folder === '' ? 'project.godot' : `${folder}/project.godot`
  if (git(ws.root, ['ls-tree', '--full-tree', '--name-only', sha, '--', file]) === '')
    throw new ToolError('INVALID_ARGUMENT', `${ref} holds no ${file}: it predates the project.`, {
      ref,
      sha,
      missing: file,
    })
}

/**
 * The mark of a scratch worktree whose setup finished, in the worktree's own git folder, so its
 * status stays clean and `git worktree remove` takes it along.
 */
const readyMark = (checkout: string): string =>
  git(checkout, ['rev-parse', '--path-format=absolute', '--git-path', 'godot-dev-scratch-ready'])

/** Checks out `sha` at `checkout` without smudging LFS files; scratchSetup fills them. */
async function checkoutScratch(ctx: Context, checkout: string, sha: string): Promise<void> {
  mkdirSync(dirname(checkout), { recursive: true })
  // git-lfs smudges file by file, fetching each object it lacks on its own; the checkout leaves
  // pointers, and one lfs pull fills them from the store every worktree shares, fetching in a batch.
  requireSuccess(
    await run(['git', 'worktree', 'add', '--detach', checkout, sha], {
      cwd: ctx.ws.root,
      env: { ...ctx.env, GIT_LFS_SKIP_SMUDGE: '1' },
      signal: ctx.signal,
      timeoutMs: 300000,
      log: jobOf(ctx).log('scratch_checkout'),
    }),
  )
}

/**
 * Readies the project at `path` in the scratch worktree at `checkout`: its LFS files pulled when
 * the project uses LFS, the import cache seeded from this checkout's, its packages installed and the
 * project imported. Run again in full on reuse until it has finished once.
 */
async function scratchSetup(ctx: Context, checkout: string, path: string): Promise<void> {
  const nested = { ...ctx, ws: workspace(path) }
  if (usesLfs(nested.ws))
    requireSuccess(
      await run(['git', 'lfs', 'pull'], {
        cwd: checkout,
        env: ctx.env,
        signal: ctx.signal,
        timeoutMs: 300000,
        log: jobOf(ctx).log('scratch_lfs'),
      }),
    )
  if (existsSync(join(ctx.ws.root, '.godot')))
    cpSync(join(ctx.ws.root, '.godot'), join(path, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    })
  await installPackages(nested)
  await importProject(nested)
  writeFileSync(readyMark(checkout), `${new Date().toISOString()}\n`)
}

/**
 * A scratch worktree of `ref` with the project readied in it, or the clean one an earlier run left
 * of the same commit, finishing its setup when that run stopped short of it.
 *
 * @throws GIT_REQUIRED outside git; INVALID_ARGUMENT when `ref` holds no project at its folder;
 * WORKTREE_MISMATCH or WORKTREE_DIRTY when the existing one can't be reused.
 */
export async function scratchAdd(ctx: Context, ref: string): Promise<ScratchTree> {
  if (ctx.ws.gitRoot === null)
    throw new ToolError(
      'GIT_REQUIRED',
      'Scratch worktrees and committed exports require a Git repository.',
    )
  const sha = git(ctx.ws.root, ['rev-parse', '--verify', `${ref}^{commit}`])
  requireProject(ctx.ws, ref, sha)
  const checkout = join(ctx.ws.state, 'scratch', sha.slice(0, 10))
  const path = join(checkout, projectFolder(ctx.ws))
  const reused = existsSync(checkout)
  if (reused) requireReusable(checkout, sha)
  else await checkoutScratch(ctx, checkout, sha)
  if (!existsSync(readyMark(checkout))) await scratchSetup(ctx, checkout, path)
  return { path, reused, sha }
}

/** Copies a scratch worktree's jobs, evidence and logs into this checkout's evidence. */
function preserveScratch(ctx: Context, full: string): string {
  const evidence = join(
    ctx.ws.state,
    'evidence',
    'worktrees',
    `${Date.now()}-${full.split('/').at(-1)}`,
  )
  for (const dir of [
    '.tmp/godot-dev/jobs',
    '.tmp/godot-dev/evidence',
    '.tmp/evidence',
    '.tmp/logs',
  ])
    if (existsSync(join(full, dir)))
      cpSync(join(full, dir), join(evidence, dir), { recursive: true })
  atomicJson(join(evidence, 'manifest.json'), {
    source: full,
    head: git(full, ['rev-parse', 'HEAD']),
    preservedAt: new Date().toISOString(),
    artifactPathMapping: { from: full, to: evidence },
  })
  return evidence
}

/** Deregisters each registered worktree whose folder is empty, locked or not, and removes it. */
function pruneEmpty(ctx: Context): string[] {
  const empty = emptyWorktrees(ctx.ws)
  for (const path of empty) {
    // `git worktree prune` skips a locked worktree; it prunes one whose `.git` is gone.
    Bun.spawnSync(['git', 'worktree', 'unlock', path], { cwd: ctx.ws.root, env: ctx.env })
    rmdirSync(path)
  }
  if (empty.length > 0) git(ctx.ws.root, ['worktree', 'prune'])
  return empty
}

/** The scratch worktree a path names: the worktree's root, from its project folder in it. */
function scratchCheckout(ws: Workspace, full: string): string {
  const folder = projectFolder(ws)
  return folder !== '' && full.endsWith(`/${folder}`) ? full.slice(0, -folder.length - 1) : full
}

export async function scratchRemove(ctx: Context, path?: string): Promise<unknown> {
  const pruned = pruneEmpty(ctx)
  if (path === undefined || pruned.includes(scratchCheckout(ctx.ws, localPath(ctx.ws, path))))
    return { pruned }
  const full = scratchCheckout(ctx.ws, localPath(ctx.ws, path, true))
  if (!full.startsWith(join(ctx.ws.state, 'scratch') + '/'))
    throw new ToolError(
      'WORKTREE_NOT_OWNED',
      'Only scratch worktrees owned by this checkout can be removed.',
    )
  const listed = git(ctx.ws.root, ['worktree', 'list', '--porcelain'])
  if (!listed.split('\n').includes(`worktree ${full}`))
    throw new ToolError('WORKTREE_NOT_OWNED', 'Path is not a registered scratch worktree.')
  if (git(full, ['status', '--porcelain']) !== '')
    throw new ToolError(
      'WORKTREE_DIRTY',
      'Scratch worktree has uncommitted changes; preserve or commit them first.',
    )
  const project = join(full, projectFolder(ctx.ws))
  const evidence = preserveScratch(ctx, project)
  const adoptedJobs = adoptJobs(workspace(project), ctx.ws)
  requireSuccess(
    await run(['git', 'worktree', 'remove', full], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      timeoutMs: 60000,
    }),
  )
  return { removed: full, evidence, adoptedJobs, pruned }
}

define({
  name: 'worktree add',
  description:
    "Make a detached, imported scratch worktree of a commit under .tmp/godot-dev/scratch/, with the project's own Bun packages installed as setup installs them (when it has a bun.lock), to run older code and its gate beside the tree (its LFS files pulled when the project uses LFS); reuses a clean one of the same commit, finishing its setup when an earlier run stopped short of it. Refuses a ref that holds no project.godot at the project's folder (INVALID_ARGUMENT), as one from before the project moved there.",
  schema: z
    .object({ ref: z.string().describe('The commit, branch or tag to check out.') })
    .strict(),
  positional: ['ref'],
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) => scratchAdd(ctx, input.ref),
})
define({
  name: 'worktree remove',
  description:
    "Copy a scratch worktree's jobs, evidence and logs into this checkout's evidence, and its jobs into this checkout's jobs by id (so job inspect and job wait still find them), then remove it; refuses one with uncommitted changes. First it prunes every registered worktree whose folder is empty (doctor's emptyWorktrees), locked or not, on which `git worktree remove` fails; their branches stay. Without a path it only prunes.",
  schema: z
    .object({
      path: z
        .string()
        .optional()
        .describe('The scratch worktree, as worktree add returned it; omit it only to prune.'),
    })
    .strict(),
  positional: ['path'],
  job: true,
  exclusive: true,
  handler: (ctx, input) => scratchRemove(ctx, input.path),
})
