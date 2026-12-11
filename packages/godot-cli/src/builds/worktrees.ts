import { constants, cpSync, existsSync, mkdirSync, readFileSync, rmdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { atomicJson, git, ToolError, requireSuccess, run } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { localPath, subfolderRefusal, workspace } from '../core/context.ts'
import { emptyWorktrees } from '../core/disk.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { importProject } from '../engine/godot.ts'
import { adoptJobs } from '../jobs/retention.ts'
import { installPackages } from '../setup/setup.ts'

/** A scratch worktree of one commit, and whether an earlier run left it. */
export interface ScratchTree {
  readonly path: string
  readonly reused: boolean
  readonly sha: string
}

/**
 * An existing scratch worktree of the same commit, kept only while it holds nothing pending.
 * @param path - The path.
 * @param sha - The commit.
 * @returns An existing scratch worktree of the same commit, kept only while it holds nothing
 *   pending.
 */
function reuseScratch(path: string, sha: string): ScratchTree {
  if (git(path, ['rev-parse', 'HEAD']) !== sha)
    throw new ToolError('WORKTREE_MISMATCH', 'Scratch path holds another revision.', { path })
  if (git(path, ['status', '--porcelain']) !== '')
    throw new ToolError(
      'WORKTREE_DIRTY',
      'An existing scratch worktree has pending changes; preserve them before reuse.',
      { path },
    )
  return { path, reused: true, sha }
}

async function checkoutScratch(ctx: Context, path: string, sha: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true })
  // git-lfs smudges file by file, fetching each object it lacks on its own; the checkout leaves
  // pointers, and one lfs pull fills them from the store every worktree shares, fetching in a batch.
  requireSuccess(
    await run(['git', 'worktree', 'add', '--detach', path, sha], {
      cwd: ctx.ws.root,
      env: { ...ctx.env, GIT_LFS_SKIP_SMUDGE: '1' },
      signal: ctx.signal,
      timeoutMs: 300000,
      log: jobOf(ctx).log('scratch_checkout'),
    }),
  )
  if (
    existsSync(join(path, '.gitattributes')) &&
    readFileSync(join(path, '.gitattributes'), 'utf8').includes('filter=lfs')
  )
    requireSuccess(
      await run(['git', 'lfs', 'pull'], {
        cwd: path,
        env: ctx.env,
        signal: ctx.signal,
        timeoutMs: 300000,
        log: jobOf(ctx).log('scratch_lfs'),
      }),
    )
}

export async function scratchAdd(ctx: Context, ref: string): Promise<ScratchTree> {
  if (ctx.ws.gitRoot === null)
    throw new ToolError(
      'GIT_REQUIRED',
      'Scratch worktrees and committed exports require a Git repository.',
    )
  const refusal = subfolderRefusal(ctx.ws, 'A scratch worktree')
  if (refusal !== undefined) throw refusal
  const sha = git(ctx.ws.root, ['rev-parse', '--verify', `${ref}^{commit}`])
  const path = join(ctx.ws.state, 'scratch', sha.slice(0, 10))
  if (existsSync(path)) return reuseScratch(path, sha)
  await checkoutScratch(ctx, path, sha)
  if (existsSync(join(ctx.ws.root, '.godot')))
    cpSync(join(ctx.ws.root, '.godot'), join(path, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    })
  const nested = { ...ctx, ws: workspace(path) }
  await installPackages(nested)
  await importProject(nested)
  return { path, reused: false, sha }
}

/**
 * Copies a scratch worktree's jobs, evidence and logs into this checkout's evidence.
 * @param ctx - The operation's context.
 * @param full - The full path.
 * @returns The text.
 */
function preserveScratch(ctx: Context, full: string): string {
  const evidence = join(
    ctx.ws.state,
    'evidence',
    'worktrees',
    `${Date.now()}-${full.split('/').at(-1)}`,
  )
  for (const dir of [
    '.tmp/godot-cli/jobs',
    '.tmp/godot-cli/evidence',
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

/**
 * Deregisters each registered worktree whose folder is empty, locked or not, and removes it.
 * @param ctx - The operation's context.
 * @returns The texts.
 */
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

export async function scratchRemove(ctx: Context, path?: string): Promise<unknown> {
  const pruned = pruneEmpty(ctx)
  if (path === undefined || pruned.includes(localPath(ctx.ws, path))) return { pruned }
  const full = localPath(ctx.ws, path, true)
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
  const evidence = preserveScratch(ctx, full)
  const adoptedJobs = adoptJobs(workspace(full), ctx.ws)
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
    "Make a detached, imported scratch worktree of a commit under .tmp/godot-cli/scratch/, with the project's own Bun packages installed as setup installs them (when it has a bun.lock), to run older code and its gate beside the tree; reuses a clean one of the same commit. Refuses a project in a subfolder of its repository (PROJECT_IN_SUBFOLDER).",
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
