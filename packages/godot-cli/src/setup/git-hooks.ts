// The commit and merge hooks setup installs, shared by every worktree: each runs the staged gate.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'
import { ownEnv } from '@benfeather-skills/engine-runtime'

import { subfolderRefusal } from '../core/context.ts'
import { define, z } from '../core/operations.ts'
import { concludingMergeVariable } from './concluding-merge.ts'

const hookMarker = '# Installed by godot-cli hooks install.'

/**
 * Whether a line of code in a hook, not a comment, runs the repository gate.
 * @param hook - The hook.
 * @returns Whether a line of code in a hook, not a comment, runs the repository gate.
 */
function runsGate(hook: string): boolean {
  return hook
    .split('\n')
    .filter((line) => !/^\s*#/u.test(line))
    .some((line) => /godot-cli['"]?\s+verify\b/u.test(line))
}

/**
 * Another installer's hook, which is kept: with a warning unless it runs the gate too.
 * @param path - The path.
 * @param existing - The existing.
 * @returns What it gives.
 */
function keptHook(path: string, existing: string) {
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
          'Another installer wrote it, and it does not run godot-cli verify, so commits through this hook skip the gate. Merge the two by hand.',
      }
}

/**
 * The hook script, for both hooks: the gate through godot-cli on PATH, which every worktree shares.
 * Git runs pre-merge-commit before it writes MERGE_HEAD, so that hook tells the gate it concludes a
 * merge.
 */
const hookScript = `#!/bin/sh
${hookMarker}
if [ "\${0##*/}" = pre-merge-commit ]; then export ${concludingMergeVariable}=1; fi
if command -v godot-cli >/dev/null 2>&1; then exec godot-cli verify --quiet --staged; fi
echo 'godot-cli is not on PATH, so the gate cannot run. Install it, or commit with --no-verify.' >&2
exit 1
`

function installHook(path: string) {
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''
  // Another installer's hook is never overwritten, so setup goes on beside it.
  if (existing !== '' && !existing.includes(hookMarker)) return keptHook(path, existing)
  if (existing !== hookScript) writeFileSync(path, hookScript)
  chmodSync(path, 0o755)
  return { installed: true, path }
}

function installHooks(ws: Workspace): unknown {
  if (ws.gitRoot === null) return { installed: false, reason: 'Project has no Git repository.' }
  if (ownEnv()['CLAUDE_CODE_REMOTE'] === 'true')
    return { installed: false, reason: 'Cloud session: the gate runs where its branch lands.' }
  const hooks = join(ws.commonDir, 'hooks')
  mkdirSync(hooks, { recursive: true })
  return {
    preCommit: installHook(join(hooks, 'pre-commit')),
    preMergeCommit: installHook(join(hooks, 'pre-merge-commit')),
  }
}

/**
 * Setup's hooks step: the hooks installed, or for a project in a subfolder of its repository none,
 * the refusal hooks install meets given as the reason, so the rest of setup goes on.
 * @param ws - The checkout.
 * @returns Setup's hooks step.
 */
export function setupHooks(ws: Workspace): unknown {
  const refusal = subfolderRefusal(ws, 'hooks install')
  return refusal === undefined
    ? installHooks(ws)
    : { installed: false, code: refusal.code, reason: refusal.message }
}

define({
  name: 'hooks install',
  description:
    'Install the pre-commit and pre-merge-commit hooks, shared by every worktree. Both run the staged gate (godot-cli verify --quiet --staged), which skips the Godot steps for a commit of only tools, docs and repository files; pre-merge-commit also tells it that it concludes a merge, as git writes MERGE_HEAD only after that hook. Refuses a project in a subfolder of its repository (PROJECT_IN_SUBFOLDER). Each hook from another installer is kept, with a warning unless it runs the gate too. Setup runs it.',
  schema: z.object({}).strict(),
  handler: (ctx) => {
    const refusal = subfolderRefusal(ctx.ws, 'hooks install')
    if (refusal !== undefined) throw refusal
    return installHooks(ctx.ws)
  },
})
