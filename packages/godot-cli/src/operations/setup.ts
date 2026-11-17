import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { z } from 'zod'

import { packageRoot, toolRoot } from '../core/config.ts'
import { ToolError, type Workspace } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { run, requireSuccess } from '../core/process.ts'
import { usesLfs } from '../core/setup-state.ts'
import { importProject, ignoreGenerated } from './godot.ts'
import { installMcp, blenderCheck } from './mcp.ts'

const hookMarkers = [
  '# Installed by godot-dev hooks install.',
  '# Installed by pests hooks install.',
  '# Installed by tools/install_hooks.sh.',
]

/** Whether a line of code in a hook, not a comment, runs the repository gate. */
function runsGate(hook: string): boolean {
  return hook
    .split('\n')
    .filter((line) => !/^\s*#/u.test(line))
    .some((line) => /tools\/dev['"]?\s+verify\b|tools\/check\.sh/u.test(line))
}

/** Another installer's hook, which is kept: with a warning unless it runs the gate too. */
function keptHook(path: string, existing: string): unknown {
  return runsGate(existing)
    ? {
        installed: false,
        kept: path,
        reason: 'Another installer wrote it, and it runs the gate too.',
      }
    : {
        installed: false,
        kept: path,
        warning:
          'Another installer wrote it, and it does not run tools/dev verify, so commits here skip the gate. Merge the two by hand.',
      }
}

/** The hook script, launching the toolkit by its path from the checkout. */
function hookScript(root: string): string {
  // Worktrees share this hook, including old branches: dispatch using the current checkout, whose
  // verify may predate --staged (an unknown option fails every commit there).
  const toolkit = relative(root, toolRoot)
  if (toolkit.startsWith('../'))
    throw new ToolError(
      'HOOK_TOOLKIT_OUTSIDE_PROJECT',
      'Install a local toolkit before adding its Git hook.',
    )
  const launch = "'" + `${toolkit}/dev`.replaceAll("'", "'\"'\"'") + "'"
  const content =
    '#!/bin/sh\n# Installed by godot-dev hooks install.\nif [ -x tools/dev ]; then\n  if tools/dev verify --help 2>/dev/null | grep -q -- --staged; then exec tools/dev verify --quiet --staged; fi\n  exec tools/dev verify --quiet\nfi\nif [ -x tools/check.sh ]; then exec tools/check.sh --quiet; fi\necho "No repository verification command found" >&2\nexit 1\n'
  return content.replaceAll('tools/dev', launch)
}

function installHooks(ws: Workspace): unknown {
  if (!ws.hasGit) return { installed: false, reason: 'Project has no Git repository.' }
  if (process.env['CLAUDE_CODE_REMOTE'] === 'true')
    return { installed: false, reason: 'Cloud session: merge runs the gate when its branch lands.' }
  const path = join(ws.commonDir, 'hooks/pre-commit')
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''
  // Another installer's hook is never overwritten, so setup goes on beside it.
  if (existing !== '' && !hookMarkers.some((marker) => existing.includes(marker)))
    return keptHook(path, existing)
  const script = hookScript(ws.root)
  mkdirSync(join(ws.commonDir, 'hooks'), { recursive: true })
  writeFileSync(path, script)
  chmodSync(path, 0o755)
  return { installed: true, path }
}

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
      log: ctx.job!.log('lfs'),
    }),
  )
}

async function setup(ctx: Context, input: Readonly<{ blender: boolean }>): Promise<unknown> {
  await allowDirenv(ctx)
  await pullLfs(ctx)
  requireSuccess(
    await run(['bun', 'install', '--frozen-lockfile', '--ignore-scripts'], {
      cwd: packageRoot,
      env: ctx.env,
      signal: ctx.signal,
      log: ctx.job!.log('packages'),
    }),
  )
  const hooks = installHooks(ctx.ws)
  ignoreGenerated(ctx)
  if (input.blender) {
    await blenderCheck(ctx)
  }
  const mcp = await installMcp(ctx)
  return { import: await importProject(ctx), mcp, hooks }
}

define({
  name: 'hooks install',
  description:
    "Install the pre-commit hook that runs the gate (tools/dev verify --quiet --staged, which skips the Godot steps for a commit of only toolkit, docs and repository files), shared by every worktree; another installer's hook is kept, with a warning unless it runs the gate too. Setup runs it.",
  schema: z.object({}).strict(),
  handler: (ctx) => installHooks(ctx.ws),
})
define({
  name: 'setup',
  description:
    'Ready a clone or worktree: packages, LFS, the pre-commit hook, MCP host registration, ignored folders and the import cache. Run it once in each new checkout, first: until it has, the operations that start Godot (verify, test, scenario run, engine run, play, merge) refuse it with SETUP_REQUIRED. It also recovers a checkout a run before it imported with LFS pointers (see import).',
  schema: z
    .object({
      blender: z
        .boolean()
        .default(false)
        .describe('Also install and check the Blender MCP server; default skips Blender.'),
    })
    .strict(),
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
