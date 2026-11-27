// Where a checkout's copy of godot-dev's toolkit extension stands for doctor and setup: whether the
// project needs it, how its copy stands and whether git tracks it, with the fix when it falls short.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, type Workspace } from 'dev-runtime'

import { extensionStanding, type ExtensionState } from '../mcp-extension/extension-standing.ts'
import { extensionRecovery } from '../mcp-extension/install-mcp-extension.ts'
import { extensionPath, toolkitAddon } from '../mcp-extension/mcp-extension.ts'

/**
 * The extension's health: unneeded without the toolkit add-on, else how the bundle stands as a
 * whole and whether git tracks it.
 */
export type ExtensionHealth = Readonly<
  | { needed: false; reason: string }
  | { needed: true; standing: Exclude<ExtensionState, 'removed'>; tracked: boolean; next?: string }
>

type Standing = Extract<ExtensionHealth, { needed: true }>['standing']

const folder = dirname(extensionPath)

function standingOf(root: string): Standing {
  const found = new Set(extensionStanding(root).scripts.map((script) => script.found))
  if (found.has('edited')) return 'edited'
  if (found.has('newer')) return 'newer'
  if (found.size === 1 && found.has('absent')) return 'absent'
  return found.has('absent') || found.has('older') ? 'older' : 'current'
}

function nextStep(standing: Standing, tracked: boolean): string | undefined {
  if (standing === 'absent' || standing === 'older')
    return `Run \`godot-dev mcp addon --extension-only\` (or \`godot-dev setup\`), which installs it, then commit ${folder}/.`
  if (standing === 'edited') return `${extensionRecovery} Then commit ${folder}/.`
  return tracked ? undefined : `Commit ${folder}/, so every checkout has the extension.`
}

/**
 * Whether the checkout needs godot-dev's toolkit extension (it has the toolkit add-on), how its
 * copy stands and whether git tracks every file of it, with the next step when it falls short.
 *
 * @param ws - The checkout.
 * @returns The extension's health; `next` names the fix when there is one.
 */
export function extensionHealth(ws: Workspace): ExtensionHealth {
  if (!existsSync(join(ws.root, toolkitAddon)))
    return { needed: false, reason: `No ${toolkitAddon}/, whose extension it is.` }
  const standing = standingOf(ws.root)
  // Untracked here counts ignored files too: an ignored extension is never committed either.
  const tracked =
    ws.gitRoot === null || git(ws.root, ['ls-files', '--others', '--', folder]).trim() === ''
  const next = nextStep(standing, tracked)
  return { needed: true, standing, tracked, ...(next === undefined ? {} : { next }) }
}
