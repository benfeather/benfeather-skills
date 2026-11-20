import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { ToolError } from 'dev-runtime'

import { helperRoot } from '../core/config.ts'
import { installOrder } from './extension-order.ts'
import { extensionProtocolMatches, type ProbeCall } from './extension-protocol-matches.ts'
import { inspectScript, type Inspected } from './inspect-extension-script.ts'
import { extensionPath } from './mcp-extension.ts'
import {
  restoreExtensionInstall,
  type ExtensionChanges,
  type ExtensionRemoval,
} from './restore-extension-install.ts'
import { staleHelpers } from './stale-helpers.ts'

const recovery =
  'Run godot-dev mcp addon --replace-extension with the editor closed to reinstall it.'
const destination = dirname(extensionPath)

/**
 * How a project's copy of a shipped script relates to the bundled one, by the bundle's version;
 * removed for a stamped script of an older bundle that the shipped one no longer has.
 */
export type ExtensionState = 'absent' | 'older' | 'current' | 'newer' | 'edited' | 'removed'

/** Scripts to write into the project, each by its path from the project root and its source. */
export type ExtensionScripts = readonly { readonly path: string; readonly source: string }[]

/** The offline add-on install's overwrite choice, or the editor callbacks that install and check. */
export type ExtensionInstallMode =
  | { readonly kind: 'addon'; readonly replace: boolean }
  | {
      readonly kind: 'editor'
      readonly tools: readonly ProbeCall[]
      readonly installAndCompile: (scripts: ExtensionScripts) => Promise<void>
      readonly refreshExtensions: () => Promise<unknown>
    }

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

type Script = Inspected & { readonly found: ExtensionState }

type Relation = 'behind' | 'level' | 'ahead'

const versionOf = (bytes: Buffer | null | undefined) =>
  Number(/^const VERSION := (\d+)$/mu.exec(bytes?.toString('latin1') ?? '')?.[1] ?? 0)

/** Where the project's bundle stands against the shipped one, by the main script's VERSION. */
function relationOf(scripts: readonly Inspected[]): Relation {
  const main = scripts.find(({ path }) => path === extensionPath)
  const project = versionOf(main?.copy)
  const shipped = versionOf(main?.stamped)
  if (project === shipped) return 'level'
  return project > shipped ? 'ahead' : 'behind'
}

function stateOf(match: Inspected['match'], relation: Relation): ExtensionState {
  switch (match) {
    case 'absent':
    case 'current':
    case 'edited':
      return match
    // Every pre-trailer release is in the frozen list, below every stamped one.
    case 'legacy':
      return 'older'
    // A stamped copy with another body at the shipped version came from a newer godot-dev: the
    // extension's VERSION is bumped with every change to it.
    case 'stamped':
      return relation === 'behind' ? 'older' : 'newer'
    default:
      return match satisfies never
  }
}

/** The scripts to write: none while a newer or edited copy holds the bundle, unless replacing. */
function writesFor(scripts: readonly Script[], mode: ExtensionInstallMode): readonly Script[] {
  const pending = scripts.filter(({ found }) => found !== 'current')
  if (mode.kind === 'addon' && mode.replace) return pending
  return holderOf(scripts) === undefined ? pending : []
}

/** Removes the stale scripts and their .uid files. */
function removeStale(removals: readonly ExtensionRemoval[]): void {
  for (const { file, uid } of removals) {
    rmSync(file)
    if (uid !== null) rmSync(`${file}.uid`)
  }
}

type Changes = ExtensionChanges<Script>

async function installInEditor(
  scripts: readonly Script[],
  changes: Changes,
  mode: Extract<ExtensionInstallMode, { kind: 'editor' }>,
): Promise<void> {
  const edited = scripts.find(({ found }) => found === 'edited')
  if (edited !== undefined)
    throw new ToolError(
      'EXTENSION_UNRECOGNISED',
      `${edited.file} differs from the shipped extension. ${recovery}`,
    )
  const newer = scripts.filter(({ found }) => found === 'newer')
  if (newer.length > 0) {
    if (!extensionProtocolMatches(await mode.refreshExtensions(), mode.tools))
      throw new ToolError(
        'EXTENSION_INCOMPATIBLE',
        `${newer.map(({ file }) => file).join(', ')} require compatible editor commands for ${mode.tools.map(({ name }) => name).join(', ')}. ${recovery}`,
      )
    return
  }
  if (changes.writes.length === 0) return
  try {
    // The stale scripts go first, so the compile and the refresh see the bundle as it will stand.
    removeStale(changes.removals)
    await mode.installAndCompile(
      changes.writes.map(({ path, stamped }) => ({ path, source: stamped.toString('utf8') })),
    )
  } catch (error) {
    await restoreExtensionInstall(changes, error, mode.refreshExtensions)
  }
}

async function installOffline(root: string, changes: Changes): Promise<void> {
  if (changes.writes.length === 0) return
  let current: Script | undefined
  try {
    mkdirSync(join(root, destination), { recursive: true })
    for (const write of changes.writes) {
      current = write
      writeFileSync(write.file, write.stamped)
    }
    current = undefined
    removeStale(changes.removals)
  } catch (error) {
    const writes = changes.writes.map((write) => ({ ...write, partial: write === current }))
    await restoreExtensionInstall({ ...changes, writes }, error)
  }
}

/** The copy that holds the bundle back: the first that is newer or edited, if any. */
const holderOf = (scripts: readonly Script[]) =>
  scripts.find(({ found }) => found === 'newer' || found === 'edited')

function report(
  script: Script,
  installed: boolean,
  mode: ExtensionInstallMode,
  holder?: Script,
): ExtensionOutcome {
  const { path, found } = script
  const skipped = mode.kind === 'addon' && !installed && found !== 'current'
  const heldBy =
    holder === undefined || holder === script ? '' : `, held by ${holder.path} (${holder.found})`
  const note = skipped ? `Skipped ${path} (${found}${heldBy}). ${recovery}` : null
  return { path, found, installed, note }
}

/**
 * Installs every script of the bundle folder over a recognised older bundle or at vacant paths, as
 * one unit: while any copy is newer or edited, it writes none of them, and a skipped script's note
 * names the copy that held it. Each script is written after the scripts it preloads. Upgrading an
 * older bundle removes the scripts godot-dev stamped that the shipped bundle no longer has. The
 * main script's VERSION dates the bundle, and the editor's registered protocol is checked before a
 * newer bundle is reused.
 *
 * @param root - Project checkout holding the extension.
 * @param mode - Editor callbacks or the offline add-on install's overwrite preference.
 * @param bundle - Directory containing godot-dev's shipped extension scripts.
 * @returns Each script's previous state, whether it was installed, and any skip note, in install
 *   order, then each stale script removed.
 * @throws EXTENSION_PATH_BLOCKED when a non-directory or non-regular entry occupies the install
 *   path, in either mode. In editor mode, EXTENSION_UNRECOGNISED for an edited or unknown copy and
 *   EXTENSION_INCOMPATIBLE when a newer bundle's registered commands don't accept mode.tools.
 *   Errors from installAndCompile and refreshExtensions, and file system errors, propagate after
 *   the written scripts are rolled back and the removed ones put back; a failed rollback wraps them
 *   as restoreExtensionInstall describes.
 */
export async function installMcpExtension(
  root: string,
  mode: ExtensionInstallMode,
  bundle = join(helperRoot, 'mcp_extension'),
): Promise<readonly ExtensionOutcome[]> {
  const missingDirs = missingDirectories(root)
  const names = readdirSync(bundle, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.gd'))
    .map(({ name }) => name)
  const sources = new Map(names.map((name) => [name, readFileSync(join(bundle, name), 'utf8')]))
  const inspected = installOrder(sources).map((name) =>
    inspectScript(root, bundle, join(destination, name)),
  )
  const relation = relationOf(inspected)
  const scripts = inspected.map((script) => ({ ...script, found: stateOf(script.match, relation) }))
  const writes = writesFor(scripts, mode)
  const removals =
    relation === 'behind' && writes.length > 0
      ? staleHelpers(join(root, destination), new Set(names))
      : []
  const changes = { writes, removals, missingDirs }
  if (mode.kind === 'editor') await installInEditor(scripts, changes, mode)
  else await installOffline(root, changes)
  const holder = holderOf(scripts)
  const removed = removals.map(({ file }) => ({
    path: join(destination, basename(file)),
    found: 'removed' as const,
    installed: false,
    note: null,
  }))
  return [
    ...scripts.map((script) => report(script, writes.includes(script), mode, holder)),
    ...removed,
  ]
}
