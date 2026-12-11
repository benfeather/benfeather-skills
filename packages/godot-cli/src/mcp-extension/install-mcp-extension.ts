import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import {
  extensionStanding,
  holderOf,
  shippedBundle,
  type ExtensionState,
  type StandingScript,
} from './extension-standing.ts'
import { extensionPath } from './mcp-extension.ts'
import {
  restoreExtensionInstall,
  type ExtensionChanges,
  type ExtensionRemoval,
} from './restore-extension-install.ts'
import { staleHelpers } from './stale-helpers.ts'

/** What reinstalls a newer or edited copy the install keeps. */
export const extensionRecovery =
  'Run godot-cli mcp addon --extension-only --replace-extension to reinstall it.'
const destination = dirname(extensionPath)

/** Whether the install overwrites a newer or edited copy. */
export type ExtensionInstallMode = { readonly replace: boolean }

/** One script's previous state, whether it was installed, and any skip note. */
export type ExtensionOutcome = {
  readonly path: string
  readonly found: ExtensionState
  readonly installed: boolean
  readonly note: string | null
}

function missingDirectories(root: string): string[] {
  return [dirname(destination), destination].flatMap((path) => {
    const dir = join(root, path)
    // A folder may be a symlink into another checkout, so follow it as a folder.
    const entry = statSync(dir, { throwIfNoEntry: false })
    if (entry === undefined) return [dir]
    if (!entry.isDirectory())
      throw new ToolError(
        'EXTENSION_PATH_BLOCKED',
        `Move the non-directory entry at ${dir} out of the install path first.`,
      )
    return []
  })
}

/**
 * The scripts to write: none while a newer or edited copy holds the bundle, unless replacing.
 * @param scripts - The scripts.
 * @param mode - The mode.
 * @returns The scripts to write.
 */
function writesFor(
  scripts: readonly StandingScript[],
  mode: ExtensionInstallMode,
): readonly StandingScript[] {
  const pending = scripts.filter(({ found }) => found !== 'current')
  if (mode.replace) return pending
  return holderOf(scripts) === undefined ? pending : []
}

/**
 * Removes the stale scripts and their .uid files.
 * @param removals - The removals.
 */
function removeStale(removals: readonly ExtensionRemoval[]): void {
  for (const { file, uid } of removals) {
    rmSync(file)
    if (uid !== null) rmSync(`${file}.uid`)
  }
}

async function write(root: string, changes: ExtensionChanges<StandingScript>): Promise<void> {
  if (changes.writes.length === 0) return
  let current: StandingScript | undefined
  try {
    mkdirSync(join(root, destination), { recursive: true })
    for (const script of changes.writes) {
      current = script
      writeFileSync(script.file, script.stamped)
    }
    current = undefined
    removeStale(changes.removals)
  } catch (error) {
    const writes = changes.writes.map((script) => ({ ...script, partial: script === current }))
    await restoreExtensionInstall({ ...changes, writes }, error)
  }
}

function report(script: StandingScript, installed: boolean, holder?: StandingScript) {
  const { path, found } = script
  const skipped = !installed && found !== 'current'
  const heldBy =
    holder === undefined || holder === script ? '' : `, held by ${holder.path} (${holder.found})`
  const note = skipped ? `Skipped ${path} (${found}${heldBy}). ${extensionRecovery}` : null
  return { path, found, installed, note }
}

/**
 * Installs every script of the bundle folder over a recognised older bundle or at vacant paths, as
 * one unit, writing the files directly: while any copy is newer or edited, it writes none of them
 * unless replacing, and a skipped script's note names the copy that held it. Each script is written
 * after the scripts it preloads. Upgrading an older bundle removes the scripts godot-cli stamped
 * that the shipped bundle no longer has. The main script's VERSION dates the bundle.
 *
 * @param root - Project checkout holding the extension.
 * @param mode - Whether to overwrite a newer or edited copy.
 * @param bundle - Directory containing godot-cli's shipped extension scripts.
 * @returns Each script's previous state, whether it was installed, and any skip note, in install
 *   order, then each stale script removed.
 * @throws EXTENSION_PATH_BLOCKED when a non-directory or non-regular entry occupies the install
 *   path. File system errors propagate after the written scripts are rolled back and the removed
 *   ones put back; a failed rollback wraps them as restoreExtensionInstall describes.
 */
export async function installMcpExtension(
  root: string,
  mode: ExtensionInstallMode,
  bundle = shippedBundle,
): Promise<readonly ExtensionOutcome[]> {
  const missingDirs = missingDirectories(root)
  const { scripts, relation, names } = extensionStanding(root, bundle)
  const writes = writesFor(scripts, mode)
  const removals =
    relation === 'behind' && writes.length > 0
      ? staleHelpers(join(root, destination), new Set(names))
      : []
  await write(root, { writes, removals, missingDirs })
  const holder = holderOf(scripts)
  const removed = removals.map(({ file }) => ({
    path: join(destination, basename(file)),
    found: 'removed' as const,
    installed: false,
    note: null,
  }))
  return [...scripts.map((script) => report(script, writes.includes(script), holder)), ...removed]
}
