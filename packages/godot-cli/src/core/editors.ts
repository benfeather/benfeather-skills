import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'

// Finds this checkout's Godot editors however they were started: from the toolkit, a shell, a
// desktop launcher or the project manager. A command line names its project by --path, by a
// project.godot argument, or by neither (its working directory); each resolves through symlinks
// and relative to the process's own working directory before it is compared with the checkout.

function real(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

function projectOf(args: readonly string[], cwd: string): string | null {
  const flag = args.indexOf('--path')
  const file = args.find((arg, i) => i > 0 && arg.endsWith('project.godot'))
  const given = flag >= 0 ? args[flag + 1] : file === undefined ? '.' : dirname(file)
  if (given === undefined) return null
  return real(isAbsolute(given) ? given : resolve(cwd, given))
}

function editorCommand(args: readonly string[], windowed: boolean): boolean {
  const program = args[0]?.split('/').at(-1)?.toLowerCase() ?? ''
  if (!program.startsWith('godot')) return false
  if (!args.includes('--editor') && !args.includes('-e')) return false
  return !(windowed && args.includes('--headless'))
}

/** The pid of each Godot editor process (Linux /proc) whose project is this checkout's root. */
export function checkoutEditors(root: string, windowed = false): number[] {
  const want = real(root)
  if (want === null || !existsSync('/proc/self/cmdline')) return []
  const found: number[] = []
  for (const name of readdirSync('/proc').filter((entry) => /^\d+$/u.test(entry))) {
    try {
      const args = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').filter(Boolean)
      if (!editorCommand(args, windowed)) continue
      if (projectOf(args, realpathSync(`/proc/${name}/cwd`)) === want) found.push(Number(name))
    } catch {
      /* Processes end while /proc is being scanned. */
    }
  }
  return found
}

/** The port a process's command line gives with --lsp-port, or null. */
function lspPortOf(pid: number): number | null {
  try {
    const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
    const flag = args.indexOf('--lsp-port')
    const port = flag < 0 ? Number.NaN : Number(args[flag + 1])
    return Number.isInteger(port) && port > 0 ? port : null
  } catch {
    // The editor quit while its command line was read.
    return null
  }
}

/**
 * The language server port given by `--lsp-port` to this checkout's open editor, as a worktree's
 * editor is started; null when no open editor names one. The toolkit's plugin publishes the editor
 * setting's port (6005) instead, which a worktree's editor never binds.
 */
export function editorLspPort(root: string): number | null {
  return (
    checkoutEditors(root, true)
      .map((pid) => lspPortOf(pid))
      .find((port) => port !== null) ?? null
  )
}

const displayKeys = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'XAUTHORITY',
  'XDG_SESSION_TYPE',
  'DBUS_SESSION_BUS_ADDRESS',
]

/** The display variables a running process was started with, so its replacement opens there. */
export function displayOf(pid: number): Record<string, string> {
  try {
    const entries = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')
    return Object.fromEntries(
      entries
        .map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)])
        .filter(([key]) => key !== undefined && displayKeys.includes(key)),
    ) as Record<string, string>
  } catch {
    return {}
  }
}
