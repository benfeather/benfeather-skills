// Where a checkout's copy of godot-cli's toolkit extension stands for doctor and setup: whether the
// project needs it, how its copy stands and whether git ignores it, with the fix when it falls
// short. Setup writes the extension into each checkout, so the project ignores it rather than
// committing it: an untracked copy stops merge check with UNCOMMITTED_CHANGES (#375).
import { existsSync, lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { extensionStanding, type ExtensionState } from '../mcp-extension/extension-standing.ts'
import { extensionRecovery } from '../mcp-extension/install-mcp-extension.ts'
import { extensionPath, toolkitAddon } from '../mcp-extension/mcp-extension.ts'

/**
 * The extension's health: unneeded without the toolkit add-on, else how the bundle stands as a
 * whole and whether git ignores it (tracking none of it; true outside a git repository).
 */
export type ExtensionHealth = Readonly<
  | { needed: false; reason: string }
  | { needed: true; standing: Exclude<ExtensionState, 'removed'>; ignored: boolean; next?: string }
>

type Standing = Extract<ExtensionHealth, { needed: true }>['standing']

/** How git holds the extension's folder. */
type InGit = Readonly<{ tracked: boolean; matched: boolean }>

const folder = dirname(extensionPath)

/** The `.gitignore` line that ignores the folder, or a symlink in its place. */
const extensionIgnoreLine = `/${folder}`

function standingOf(root: string): Standing {
  const found = new Set(extensionStanding(root).scripts.map((script) => script.found))
  if (found.has('edited')) return 'edited'
  if (found.has('newer')) return 'newer'
  if (found.size === 1 && found.has('absent')) return 'absent'
  return found.has('absent') || found.has('older') ? 'older' : 'current'
}

function exitCodeOf(error: unknown): unknown {
  return error instanceof ToolError &&
    typeof error.details === 'object' &&
    error.details !== null &&
    'exitCode' in error.details
    ? error.details.exitCode
    : undefined
}

/** Whether git's ignore rules match the folder, which setup writes when it is absent. */
function ignoreMatches(root: string): boolean {
  const symlink = lstatSync(join(root, folder), { throwIfNoEntry: false })?.isSymbolicLink()
  // A trailing slash asks after a directory, as git can't stat an absent folder to know it is one;
  // a symlink is no directory to git, and a path through it is refused.
  const path = symlink === true ? folder : `${folder}/`
  try {
    git(root, ['check-ignore', '--quiet', '--no-index', '--', path])
    return true
  } catch (error) {
    if (exitCodeOf(error) === 1) return false
    throw error
  }
}

function installStep(standing: Standing): string | undefined {
  if (standing === 'absent' || standing === 'older')
    return 'Run `godot-cli mcp addon --extension-only` (or `godot-cli setup`), which installs it.'
  return standing === 'edited' ? extensionRecovery : undefined
}

function ignoreStep({ tracked, matched }: InGit): string | undefined {
  const why = 'setup writes it in each checkout, and merge check refuses an untracked copy'
  const untrack = `Untrack ${folder}/ (\`git rm -r --cached ${folder}\`)`
  const add = `\`${extensionIgnoreLine}\` to .gitignore`
  if (tracked) return matched ? `${untrack}: ${why}.` : `${untrack} and add ${add}: ${why}.`
  return matched ? undefined : `Add ${add}: ${why}.`
}

/**
 * Whether the checkout needs godot-cli's toolkit extension (it has the toolkit add-on), how its
 * copy stands and whether git ignores it, with the next step when it falls short.
 *
 * @param ws - The checkout.
 * @returns The extension's health; `next` names the fix when there is one.
 * @throws GIT_FAILED when git can't read the checkout's ignore rules.
 */
export function extensionHealth(ws: Workspace): ExtensionHealth {
  if (!existsSync(join(ws.root, toolkitAddon)))
    return { needed: false, reason: `No ${toolkitAddon}/, whose extension it is.` }
  const standing = standingOf(ws.root)
  const inGit: InGit =
    ws.gitRoot === null
      ? { tracked: false, matched: true }
      : {
          tracked: git(ws.root, ['ls-files', '--', folder]) !== '',
          matched: ignoreMatches(ws.root),
        }
  const steps = [installStep(standing), ignoreStep(inGit)].filter((step) => step !== undefined)
  const ignored = !inGit.tracked && inGit.matched
  return {
    needed: true,
    standing,
    ignored,
    ...(steps.length === 0 ? {} : { next: steps.join(' ') }),
  }
}
