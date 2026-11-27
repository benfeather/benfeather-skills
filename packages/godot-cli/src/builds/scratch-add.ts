// A scratch worktree of one commit, readied to run the project as it stood there: checked out,
// its LFS files pulled, its packages installed and the project imported.

import { constants, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, ToolError, requireSuccess, run, type Workspace } from 'dev-runtime'

import { projectFolder, workspace } from '../core/context.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { importProject } from '../engine/godot.ts'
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
 * Refuses, with INVALID_ARGUMENT naming the ref and the missing path, a commit that doesn't hold
 * the project at its folder, as one from before the project moved into it.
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
 * the project uses LFS, the import cache seeded from this checkout's, its packages installed and
 * the project imported. Run again in full on reuse until it has finished once.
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
 *   WORKTREE_MISMATCH or WORKTREE_DIRTY when the existing one can't be reused.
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
