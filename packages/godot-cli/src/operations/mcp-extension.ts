// godot-dev's toolkit extension (gd/mcp_extension/godot_dev_mcp_extension.gd) and the project's copy
// of it: which of the two wins, by the VERSION constant each declares.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { helperRoot } from '../core/config.ts'

/** Where the extension lives in a project. */
export const extensionPath = 'addons/godot_dev_mcp/godot_dev_mcp_extension.gd'

/**
 * How the project's copy stands against godot-dev's: absent or older ones are replaced; a newer
 * one, or one at the same version with other content (edited by hand), is left alone.
 */
export type ExtensionState = 'absent' | 'older' | 'current' | 'newer' | 'edited'

/** The extension's source as godot-dev ships it. */
export function extensionSource(): string {
  return readFileSync(join(helperRoot, 'mcp_extension/godot_dev_mcp_extension.gd'), 'utf8')
}

/** The VERSION a copy of the extension declares; 0 for one from before it had one. */
const versionOf = (text: string) => Number(/^const VERSION := (\d+)$/mu.exec(text)?.[1] ?? 0)

/** How the copy in the project at root stands against the source. */
export function extensionState(root: string, source: string): ExtensionState {
  const file = join(root, extensionPath)
  if (!existsSync(file)) return 'absent'
  const copy = readFileSync(file, 'utf8')
  if (copy === source) return 'current'
  const [have, want] = [versionOf(copy), versionOf(source)]
  if (have < want) return 'older'
  return have > want ? 'newer' : 'edited'
}

/** Whether a copy in this state is replaced by godot-dev's. */
export const replacesCopy = (state: ExtensionState): boolean =>
  state === 'absent' || state === 'older'

/**
 * Writes the extension into the project at root when its copy is absent or older; returns the state
 * it found.
 */
export function installExtension(root: string): ExtensionState {
  const source = extensionSource()
  const state = extensionState(root, source)
  if (replacesCopy(state)) {
    mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
    writeFileSync(join(root, extensionPath), source)
  }
  return state
}
