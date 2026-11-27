import { cpSync, existsSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, git, ToolError, requireSuccess, run, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { localPath, projectFolder, workspace } from '../core/context.ts'
import { emptyWorktrees } from '../core/environment.ts'
import { define, type Context } from '../core/operations.ts'
import { adoptJobs } from '../jobs/retention.ts'
import { scratchAdd } from './scratch-add.ts'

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
    "Make a detached, imported scratch worktree of a commit under .tmp/godot-dev/scratch/, with the project's own Bun packages installed as setup installs them (when it has a bun.lock), to run older code and its gate beside the tree (its LFS files pulled when the project uses LFS); reuses a clean one of the same commit, finishing its setup when an earlier run stopped short of it. Refuses a ref that holds no project.godot at the project's folder (INVALID_ARGUMENT), as one from before the project moved there, and a scratch folder that is no longer a worktree of its own holding the project (WORKTREE_MISMATCH), as one that was emptied: worktree remove prunes that one, and the next add makes it again.",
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
