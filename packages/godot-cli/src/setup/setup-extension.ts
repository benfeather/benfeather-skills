// setup's install of godot-dev's toolkit extension, the one place it is written into a checkout:
// editor routes only check it, so the project commits one copy every checkout shares.
import type { Workspace } from 'dev-runtime'

import { installMcpExtension } from '../mcp-extension/install-mcp-extension.ts'
import { extensionHealth, type ExtensionHealth } from './extension-health.ts'

/** What setup did with the extension: the scripts it wrote, why it skipped any, and its health. */
export type ExtensionSetup = Readonly<{
  installed: readonly string[]
  notes?: readonly string[]
  health: ExtensionHealth
}>

/**
 * Installs godot-dev's toolkit extension in a checkout that has the toolkit add-on, over an absent
 * or recognised older copy, keeping a newer or edited one.
 *
 * @param ws - The checkout.
 * @returns The scripts written, each skip's note, and the extension's health afterwards, whose
 *   `next` says to commit it when git doesn't track it yet.
 * @throws EXTENSION_PATH_BLOCKED when a non-directory entry occupies the install path.
 */
export async function setupExtension(ws: Workspace): Promise<ExtensionSetup> {
  const before = extensionHealth(ws)
  if (!before.needed) return { installed: [], health: before }
  const outcomes = await installMcpExtension(ws.root, { replace: false })
  const installed = outcomes.filter((outcome) => outcome.installed).map(({ path }) => path)
  const notes = outcomes.flatMap(({ note }) => (note === null ? [] : [note]))
  return { installed, ...(notes.length === 0 ? {} : { notes }), health: extensionHealth(ws) }
}
