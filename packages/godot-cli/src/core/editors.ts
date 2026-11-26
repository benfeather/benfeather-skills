import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

import { godotArgs, type GodotArgs } from './godot-args.ts'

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

function projectOf(args: GodotArgs, cwd: string): string | null {
  const given = args.project ?? '.'
  return real(isAbsolute(given) ? given : resolve(cwd, given))
}

// A Godot editor's command line, parsed; null for another program's. A windowed search skips one
// started --headless.
function editorArgs(cmdline: readonly string[], windowed: boolean): GodotArgs | null {
  const program = cmdline[0]?.split('/').at(-1)?.toLowerCase() ?? ''
  if (!program.startsWith('godot')) return null
  const args = godotArgs(cmdline.slice(1))
  return args.mode.kind === 'editor' && !(windowed && args.headless) ? args : null
}

/** The pid of each Godot editor process (Linux /proc) whose project is this checkout's root. */
export function checkoutEditors(root: string, windowed = false): number[] {
  const want = real(root)
  if (want === null || !existsSync('/proc/self/cmdline')) return []
  const found: number[] = []
  for (const name of readdirSync('/proc').filter((entry) => /^\d+$/u.test(entry))) {
    try {
      const cmdline = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').filter(Boolean)
      const args = editorArgs(cmdline, windowed)
      if (args === null) continue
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
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)
    return godotArgs(cmdline.slice(1)).lspPort ?? null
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
