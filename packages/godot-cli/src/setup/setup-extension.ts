// The install of godot-dev's toolkit extension by setup and mcp addon --extension-only, the places
// it is written into a checkout: editor routes only check it, and the project gitignores it, as each
// checkout gets its own copy.
import type { Workspace } from '@benfeather-skills/engine-runtime'

import {
  installMcpExtension,
  type ExtensionInstallMode,
} from '../mcp-extension/install-mcp-extension.ts'
import { extensionHealth, type ExtensionHealth } from './extension-health.ts'

/** What setup did with the extension: the scripts it wrote, why it skipped any, and its health. */
export type ExtensionSetup = Readonly<{
  installed: readonly string[]
  notes?: readonly string[]
  health: ExtensionHealth
}>

/**
 * Installs godot-dev's toolkit extension in a checkout that has the toolkit add-on, over an absent
 * or recognised older copy, keeping a newer or edited one unless told to replace it.
 *
 * @param ws - The checkout.
 * @param mode - Whether to overwrite a newer or edited copy; setup never does.
 * @returns The scripts written, each skip's note, and the extension's health afterwards, whose
 *   `next` says to gitignore it when git doesn't ignore it yet.
 * @throws EXTENSION_PATH_BLOCKED when a non-directory entry occupies the install path.
 */
export async function setupExtension(
  ws: Workspace,
  mode?: ExtensionInstallMode,
): Promise<ExtensionSetup> {
  const before = extensionHealth(ws)
  if (!before.needed) return { installed: [], health: before }
  const outcomes = await installMcpExtension(ws.root, mode ?? { replace: false })
  const installed = outcomes.filter((outcome) => outcome.installed).map(({ path }) => path)
  const notes = outcomes.flatMap(({ note }) => (note === null ? [] : [note]))
  return { installed, ...(notes.length === 0 ? {} : { notes }), health: extensionHealth(ws) }
}
