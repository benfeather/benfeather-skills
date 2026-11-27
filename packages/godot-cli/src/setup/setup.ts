import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { run, requireSuccess } from 'dev-runtime'

import { define, type Context, jobOf, z } from '../core/operations.ts'
import { importProject, ignoreGenerated } from '../engine/godot.ts'
import { installMcp } from '../mcp/mcp.ts'
import { withSpill } from '../output/spill.ts'
import { setupHooks } from './git-hooks.ts'
import { setupExtension } from './setup-extension.ts'
import { usesLfs } from './state.ts'

async function allowDirenv(ctx: Context): Promise<void> {
  if (existsSync(join(ctx.ws.root, '.envrc')) && Bun.which('direnv') !== null)
    requireSuccess(
      await run(['direnv', 'allow', '.'], { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal }),
    )
}

async function pullLfs(ctx: Context): Promise<void> {
  if (!usesLfs(ctx.ws)) return
  requireSuccess(
    await run(['git', 'lfs', 'install', '--local'], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
    }),
  )
  requireSuccess(
    await run(['git', 'lfs', 'pull'], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      timeoutMs: 300000,
      log: jobOf(ctx).log('lfs'),
    }),
  )
}

/** The Bun lockfiles a project may pin its packages with: the text one, then the older binary one. */
const bunLockfiles = ['bun.lock', 'bun.lockb'] as const

/**
 * Installs the project's own Bun packages, as its lockfile pins them, so its tool checks find their
 * tools; nothing without a Bun lockfile. On a checkout already installed it is a quick no-op.
 *
 * @returns The lockfile it installed from, or why it installed nothing
 */
export async function installPackages(
  ctx: Context,
): Promise<Readonly<{ installed: boolean; lockfile?: string; reason?: string }>> {
  const lockfile = bunLockfiles.find((name) => existsSync(join(ctx.ws.root, name)))
  if (lockfile === undefined) return { installed: false, reason: 'No bun.lock or bun.lockb.' }
  requireSuccess(
    await run(['bun', 'install', '--frozen-lockfile', '--ignore-scripts'], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      log: jobOf(ctx).log('packages'),
    }),
  )
  return { installed: true, lockfile }
}

async function setup(ctx: Context): Promise<unknown> {
  await allowDirenv(ctx)
  // Packages first: they are quick and local, and an LFS pull that fails must not leave the
  // checkout's tool checks without them too.
  const packages = await installPackages(ctx)
  await pullLfs(ctx)
  const hooks = setupHooks(ctx.ws)
  ignoreGenerated(ctx)
  const mcp = await installMcp(ctx)
  const extension = await setupExtension(ctx.ws)
  const { alsoChanged, ...imported } = await withSpill(ctx.ws, [], () => importProject(ctx))
  return {
    import: imported,
    packages,
    mcp,
    extension,
    hooks,
    ...(alsoChanged === undefined ? {} : { alsoChanged }),
  }
}

define({
  name: 'setup',
  description:
    "Ready a clone or worktree: the project's own Bun packages (bun install --frozen-lockfile, when it has a bun.lock or bun.lockb; reported as packages), LFS (git lfs pull, after the packages), the commit and merge hooks (none for a project in a subfolder of its repository, reported as hooks with PROJECT_IN_SUBFOLDER and its reason), MCP host registration, godot-dev's toolkit extension (addons/godot_dev_mcp/, when the project has the toolkit add-on addons/godot_mcp_toolkit/: written over an absent or recognised older copy, a newer or edited one kept with a note; reported as extension, whose health.next says to commit the folder while git doesn't track it, as mcp call and scene replace-instance never write it and refuse with SETUP_REQUIRED without it), ignored folders and the import cache. For a fresh checkout, it can seed from a completed import at the same commit and then validates the cache with Godot. Run it once in each new checkout, first: until it has, the operations that start Godot (verify, test, scenario run, engine run, play, merge) refuse it with SETUP_REQUIRED. It also recovers a checkout a run before it imported with LFS pointers (see import). Like import, it ends with also changed: N files and the list (alsoChanged) when its import changed files in the checkout beyond the .godot cache.",
  schema: z.object({}).strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: setup,
})

define({
  name: 'workspace ignore',
  description:
    "Write .gdignore files into the generated folders (.tmp, node_modules, build...) so Godot's importer and language server skip them.",
  schema: z.object({}).strict(),
  exclusive: true,
  handler: (ctx) => {
    ignoreGenerated(ctx)
    return { configured: true }
  },
})
