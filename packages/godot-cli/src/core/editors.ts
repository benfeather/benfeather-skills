import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import { ownEnv, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { godotArgs, type GodotArgs } from './godot-args.ts'
import { godotDataRoot } from './godot-data.ts'
import { processTable } from './process-table.ts'

// Finds this checkout's Godot editors however they were started: from the toolkit, a shell, a
// desktop launcher or the project manager. A command line names its project by --path, by a
// project.godot argument, or by neither (its working directory); each resolves through symlinks
// and relative to the process's own working directory before it is compared with the checkout.

function real(path: string): string | null {
  try {
    // The native one gives a path in the case the disk has it, which macOS's lookups ignore.
    return realpathSync.native(path)
  } catch {
    return null
  }
}

function projectOf(args: GodotArgs, cwd: string): string | null {
  const given = args.project ?? '.'
  return real(isAbsolute(given) ? given : resolve(cwd, given))
}

/**
 * Whether a headless editor is one somebody works in rather than an import: on macOS, which has no
 * private display, a worktree's editor is headless, and only an import is told to quit.
 * @param args - The editor's arguments.
 * @returns Whether it is.
 */
const staysOpen = (args: GodotArgs): boolean =>
  process.platform === 'darwin' && !args.own.some((word) => word.startsWith('--quit'))

// A Godot editor's command line, parsed; null for another program's. A windowed search skips one
// started --headless, unless it stays open.
function editorArgs(cmdline: readonly string[], windowed: boolean): GodotArgs | null {
  const program = cmdline[0]?.split('/').at(-1)?.toLowerCase() ?? ''
  if (!program.startsWith('godot')) return null
  const args = godotArgs(cmdline.slice(1))
  if (args.mode.kind !== 'editor') return null
  return windowed && args.headless && !staysOpen(args) ? null : args
}

/**
 * Each Godot editor process whose project is this checkout's root, parsed; null where the machine's
 * processes can't be read. A child an editor has forked has its command line until it runs exec,
 * so a process with the command line of a parent that is one of them is left out. An editor that
 * restarts itself is the old one's child too: it is listed once the old one has quit, or at once
 * where its command line differs.
 * @param root - The root folder.
 * @param windowed - Whether windowed.
 * @returns Each Godot editor process, or null.
 */
function editorsOn(root: string, windowed: boolean): { pid: number; args: GodotArgs }[] | null {
  const want = real(root)
  if (want === null) return []
  const found = processTable()?.flatMap(({ pid, command, folder, parent }) => {
    const args = editorArgs(command, windowed)
    if (args === null) return []
    try {
      if (projectOf(args, folder()) !== want) return []
      return [{ pid, args, line: command.join('\0'), parent: parent() }]
    } catch {
      // It ended after the table was read.
      return []
    }
  })
  if (found === undefined) return null
  const lines = new Map(found.map(({ pid, line }) => [pid, line]))
  return found.filter(({ line, parent }) => lines.get(parent) !== line)
}

/**
 * The pid of each Godot editor process whose project is this checkout's root.
 * @param root - The root folder.
 * @param windowed - Whether windowed.
 * @returns The pid of each Godot editor process.
 */
export function checkoutEditors(root: string, windowed = false): number[] {
  return editorsOn(root, windowed)?.map((editor) => editor.pid) ?? []
}

/**
 * The language server port given by `--lsp-port` to this checkout's open editor, as a worktree's
 * editor is started; null when no open editor names one. The toolkit's plugin publishes the editor
 * setting's port (6005) instead, which a worktree's editor never binds.
 * @param root - The root folder.
 * @returns The language server port given by `--lsp-port` to this checkout's open editor.
 */
export function editorLspPort(root: string): number | null {
  return (
    editorsOn(root, true)?.find((editor) => editor.args.lspPort !== undefined)?.args.lspPort ?? null
  )
}

const displayKeys: ReadonlySet<string> = new Set([
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'XAUTHORITY',
  'XDG_SESSION_TYPE',
  'DBUS_SESSION_BUS_ADDRESS',
])

/**
 * The display variables a running process was started with, so its replacement opens there.
 * @param pid - The process ID.
 * @param proc - Where Linux's /proc is; macOS, whose editors share one display, has none.
 * @returns The display variables a running process was started with, so its replacement opens
 *   there.
 */
export function displayOf(pid: number, proc = '/proc'): Record<string, string> {
  try {
    const entries = readFileSync(`${proc}/${pid}/environ`, 'utf8').split('\0')
    return Object.fromEntries(
      entries
        .map((entry): [string, string] => [
          entry.slice(0, entry.indexOf('=')),
          entry.slice(entry.indexOf('=') + 1),
        ])
        .filter(([key]) => displayKeys.has(key)),
    )
  } catch {
    return {}
  }
}

/**
 * The pids of the checkout's open editors: the processes found, or its registry's where the
 * machine's processes can't be read.
 * @param ws - The checkout.
 * @param windowed - Whether windowed.
 * @returns The pids of the checkout's open editors.
 */
export const editorPids = (ws: Workspace, windowed = false): number[] =>
  (editorsOn(ws.root, windowed) ?? registryEditors(ws)).map((editor) => editor.pid)

/**
 * The key the godot-mcp-toolkit registry files a checkout under: its path, lowercased on macOS,
 * whose filesystem ignores case.
 * @param root - The checkout's folder.
 * @returns The key.
 */
const registryKey = (root: string): string =>
  process.platform === 'darwin' ? root.toLowerCase() : root

const registryEntry = z.object({
  _key: z.string(),
  pid: z.number(),
  port: z.number(),
  // A toolkit that publishes none has no session to open; its editor still counts.
  token_path: z.string().default(''),
})

/** How to reach a live editor's MCP bridge: its port, and the file its session token is in. */
export interface EditorBridge {
  readonly pid: number
  readonly port: number
  readonly tokenPath: string
}

/**
 * The folder the godot-mcp-toolkit registry keeps an entry in for each open editor.
 * @returns The folder, which the first editor to register makes.
 */
export const registryFolder = (): string =>
  join(godotDataRoot(ownEnv()), 'godot-mcp-toolkit/entries')

/**
 * The bridges of the checkout's editors that the godot-mcp-toolkit registry lists, live.
 * @param ws - The checkout.
 * @returns The bridges.
 */
export function registryBridges(ws: Workspace): EditorBridge[] {
  const dir = registryFolder()
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    try {
      const entry = registryEntry.parse(JSON.parse(readFileSync(join(dir, name), 'utf8')))
      // oxlint-disable-next-line eslint/no-underscore-dangle -- the toolkit registry's own field name
      if (entry._key !== registryKey(ws.root) || entry.port <= 0) return []
      process.kill(entry.pid, 0)
      return [{ pid: entry.pid, port: entry.port, tokenPath: entry.token_path }]
    } catch {
      return []
    }
  })
}

/**
 * The checkout's editors the godot-mcp-toolkit registry lists, live, with their bridge ports.
 * @param ws - The checkout.
 * @returns The checkout's editors the godot-mcp-toolkit registry lists, live, with their bridge
 *   ports.
 */
export const registryEditors = (ws: Workspace): { pid: number; port: number }[] =>
  registryBridges(ws).map(({ pid, port }) => ({ pid, port }))
