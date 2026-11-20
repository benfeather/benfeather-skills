import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { ToolError } from 'dev-runtime'

import { helperRoot } from '../core/config.ts'
import { extensionProtocolMatches, type ProbeCall } from './extension-protocol-matches.ts'
import { extensionSource, type ExtensionState } from './extension-source.ts'
import { extensionPath } from './mcp-extension.ts'
import { readExtensionCopy } from './read-extension-copy.ts'
import { restoreExtensionInstall } from './restore-extension-install.ts'

const recovery =
  'Run godot-dev mcp addon --replace-extension with the editor closed to reinstall it.'
const destination = dirname(extensionPath)

/** The offline add-on install's overwrite choice, or the editor callbacks that install and check. */
export type Mode =
  | { readonly kind: 'addon'; readonly replace: boolean }
  | {
      readonly kind: 'editor'
      readonly tools: readonly ProbeCall[]
      readonly installAndCompile: (
        scripts: readonly { readonly path: string; readonly source: string }[],
      ) => Promise<void>
      readonly refreshExtensions: () => Promise<unknown>
    }

/** One script's previous state, whether it was installed, and any skip note. */
export type Outcome = {
  readonly path: string
  readonly found: ExtensionState
  readonly installed: boolean
  readonly note: string | null
}

function missingDirectories(root: string): string[] {
  return [dirname(destination), destination].flatMap((path) => {
    const dir = join(root, path)
    const entry = lstatSync(dir, { throwIfNoEntry: false })
    if (entry === undefined) return [dir]
    if (!entry.isDirectory())
      throw new ToolError(
        'EXTENSION_PATH_BLOCKED',
        `Move the non-directory entry at ${dir} out of the install path first.`,
      )
    return []
  })
}

type Script = {
  readonly path: string
  readonly file: string
  readonly copy: Buffer | null
  readonly found: ExtensionState
  readonly stamped: Buffer
  readonly hadUid: boolean
}

function inspect(root: string, bundle: string, name: string): Script {
  const path = join(destination, name)
  const file = join(root, path)
  const copy = readExtensionCopy(file)
  const { found, stamped } = extensionSource(readFileSync(join(bundle, name)), copy)
  const hadUid = lstatSync(`${file}.uid`, { throwIfNoEntry: false }) !== undefined
  return { path, file, copy, found, stamped, hadUid }
}

function shouldInstall({ found }: Script, mode: Mode): boolean {
  if (found === 'absent' || found === 'older') return true
  return mode.kind === 'addon' && mode.replace && found !== 'current'
}

async function installInEditor(
  scripts: readonly Script[],
  writes: readonly Script[],
  missingDirs: readonly string[],
  mode: Extract<Mode, { kind: 'editor' }>,
): Promise<void> {
  const edited = scripts.find((script) => script.found === 'edited')
  if (edited !== undefined)
    throw new ToolError(
      'EXTENSION_UNRECOGNISED',
      `${edited.file} differs from the shipped extension. ${recovery}`,
    )
  const newer = scripts.filter((script) => script.found === 'newer')
  try {
    if (writes.length > 0)
      await mode.installAndCompile(
        writes.map(({ path, stamped }) => ({ path, source: stamped.toString('utf8') })),
      )
    if (newer.length > 0 && !extensionProtocolMatches(await mode.refreshExtensions(), mode.tools))
      throw new ToolError(
        'EXTENSION_INCOMPATIBLE',
        `${newer.map(({ file }) => file).join(', ')} require compatible editor commands for ${mode.tools.map(({ name }) => name).join(', ')}. ${recovery}`,
      )
  } catch (error) {
    if (writes.length === 0) throw error
    await restoreExtensionInstall(writes, missingDirs, mode.refreshExtensions, error)
  }
}

function report(script: Script, installed: boolean, mode: Mode): Outcome {
  const { path, found } = script
  const skipped = mode.kind === 'addon' && !installed && (found === 'edited' || found === 'newer')
  const note = skipped ? `Skipped ${path} (${found}). ${recovery}` : null
  return { path, found, installed, note }
}

/**
 * Installs the bundled extension scripts over recognised older copies or at vacant paths. Checks
 * the editor's registered protocol before reusing newer copies.
 *
 * @param root - Project checkout holding the extension.
 * @param mode - Editor callbacks or the offline add-on install's overwrite preference.
 * @param bundle - Directory containing godot-dev's shipped extension scripts.
 * @returns Each script's previous state, whether it was installed, and any skip note.
 * @throws EXTENSION_PATH_BLOCKED when a non-directory or non-regular entry occupies the install
 *   path, in either mode. In editor mode, EXTENSION_UNRECOGNISED for an edited or unknown copy and
 *   EXTENSION_INCOMPATIBLE when a newer copy's registered commands don't accept mode.tools. Errors
 *   from installAndCompile and refreshExtensions, and file system errors, propagate; after a write,
 *   a rollback failure is attached as the propagated error's cause.
 */
export async function installMcpExtension(
  root: string,
  mode: Mode,
  bundle = join(helperRoot, 'mcp_extension'),
): Promise<readonly Outcome[]> {
  const missingDirs = missingDirectories(root)
  const scripts = readdirSync(bundle, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.gd'))
    .map(({ name }) => inspect(root, bundle, name))
  const writes = scripts.filter((script) => shouldInstall(script, mode))
  if (mode.kind === 'editor') await installInEditor(scripts, writes, missingDirs, mode)
  else if (writes.length > 0) {
    mkdirSync(join(root, destination), { recursive: true })
    for (const { file, stamped } of writes) writeFileSync(file, stamped)
  }
  return scripts.map((script) => report(script, writes.includes(script), mode))
}
