// The commit and merge hooks setup installs, shared by every worktree: each runs the staged gate.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { projectFolder } from '../core/context.ts'
import { define, z } from '../core/operations.ts'
import { concludingMergeVariable } from './concluding-merge.ts'

const hookMarker = '# Installed by godot-dev hooks install.'

/** Whether a line of code in a hook, not a comment, runs the repository gate. */
function runsGate(hook: string): boolean {
  return hook
    .split('\n')
    .filter((line) => !/^\s*#/u.test(line))
    .some((line) => /godot-dev['"]?\s+verify\b/u.test(line))
}

/** Another installer's hook, which is kept: with a warning unless it runs the gate too. */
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
          'Another installer wrote it, and it does not run godot-dev verify, so commits through this hook skip the gate. Merge the two by hand.',
      }
}

/**
 * The hook script, for both hooks: the gate through godot-dev on PATH, which every worktree shares.
 * Git runs a hook from the checkout's root, so for a project in a subfolder it enters that folder
 * first. Git runs pre-merge-commit before it writes MERGE_HEAD, so that hook tells the gate it
 * concludes a merge.
 */
function hookScript(folder: string): string {
  const enter = folder === '' ? '' : `cd '${folder.replaceAll("'", "'\\''")}' || exit 1\n`
  return `#!/bin/sh
${hookMarker}
${enter}if [ "\${0##*/}" = pre-merge-commit ]; then export ${concludingMergeVariable}=1; fi
if command -v godot-dev >/dev/null 2>&1; then exec godot-dev verify --quiet --staged; fi
echo 'godot-dev is not on PATH, so the gate cannot run. Install it, or commit with --no-verify.' >&2
exit 1
`
}

function installHook(path: string, script: string) {
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''
  // Another installer's hook is never overwritten, so setup goes on beside it.
  if (existing !== '' && !existing.includes(hookMarker)) return keptHook(path, existing)
  if (existing !== script) writeFileSync(path, script)
  chmodSync(path, 0o755)
  return { installed: true, path }
}

/** Installs both hooks in the repository's shared git directory, or says why it installed none. */
export function installHooks(ws: Workspace): unknown {
  if (ws.gitRoot === null) return { installed: false, reason: 'Project has no Git repository.' }
  if (process.env['CLAUDE_CODE_REMOTE'] === 'true')
    return { installed: false, reason: 'Cloud session: the gate runs where its branch lands.' }
  const hooks = join(ws.commonDir, 'hooks')
  mkdirSync(hooks, { recursive: true })
  const script = hookScript(projectFolder(ws))
  return {
    preCommit: installHook(join(hooks, 'pre-commit'), script),
    preMergeCommit: installHook(join(hooks, 'pre-merge-commit'), script),
  }
}

define({
  name: 'hooks install',
  description:
    'Install the pre-commit and pre-merge-commit hooks, shared by every worktree. Both run the staged gate (godot-dev verify --quiet --staged), which skips the Godot steps for a commit of only tools, docs and repository files; pre-merge-commit also tells it that it concludes a merge, as git writes MERGE_HEAD only after that hook. For a project in a subfolder of its repository, the hooks enter that folder first, as git runs them from the root of the checkout. Each hook from another installer is kept, with a warning unless it runs the gate too. Setup runs it.',
  schema: z.object({}).strict(),
  handler: (ctx) => installHooks(ctx.ws),
})
