import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { cleanEnv, ToolError, type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'

import { usesNix } from '../core/dev-shell.ts'
import { editorLspPort } from '../core/editors.ts'
import { flakeDir, flakeRef } from '../core/flake.ts'

/** A dev shell's environment, or why entering it failed. */
export type ShellOutcome = { env: Record<string, string> } | { error: string }

/**
 * What `env -0` printed in the dev shell, as its environment, or why the shell failed.
 * @param code - The code.
 * @param stdout - The stdout.
 * @param stderr - The stderr.
 * @returns What `env -0` printed in the dev shell, as its environment, or why the shell failed.
 */
export function shellOutcome(code: number, stdout: string, stderr: string): ShellOutcome {
  if (code !== 0)
    return { error: stderr.trim().split('\n').slice(-2).join(' / ') || `exit ${code}` }
  const pairs = stdout.split('\0').flatMap((entry) => {
    const at = entry.indexOf('=')
    return at > 0 ? [[entry.slice(0, at), entry.slice(at + 1)] as const] : []
  })
  return { env: Object.fromEntries(pairs) }
}

/**
 * Resolves with a promise's value, or with 'late' once the cap passes first.
 * @param promise - The promise.
 * @param capMs - The cap ms.
 * @returns What it gives.
 */
async function withinCap<T>(promise: Promise<T>, capMs: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => {
      resolve('late')
    }, capMs)
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Enters the dev shell once, within a time cap; its environment, or why it failed.
 * @param ws - The checkout.
 * @param offline - Whether offline.
 * @param capMs - The cap ms.
 * @returns The shell outcome.
 */
async function enterShell(ws: Workspace, offline: boolean, capMs: number): Promise<ShellOutcome> {
  mkdirSync(join(ws.state, 'devshell'), { recursive: true })
  // A profile keeps the shell's store paths from garbage collection between starts.
  const profile = join(ws.state, 'devshell/profile')
  const proc = Bun.spawn(
    [
      'nix',
      'develop',
      flakeRef(flakeDir(ws)),
      '--option',
      'warn-dirty',
      'false',
      '--profile',
      profile,
      ...(offline ? ['--offline'] : []),
      '--command',
      'env',
      '-0',
    ],
    { cwd: ws.root, env: cleanEnv(), stdout: 'pipe', stderr: 'pipe', detached: true },
  )
  const output = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await withinCap(proc.exited, capMs)
  if (code === 'late') {
    // Its children can hold the pipes open, so the whole group goes and the output is not awaited.
    try {
      process.kill(-proc.pid, 'SIGKILL')
    } catch {
      // The group has gone already.
    }
    return { error: `took over ${capMs / 1000} s` }
  }
  const [stdout, stderr] = await output
  return shellOutcome(code, stdout, stderr)
}

/**
 * How long the offline try may take: 10 s, or GODOT_CLI_OFFLINE_SHELL_MS, which tests shorten.
 * @returns How long the offline try may take.
 */
const offlineCapMs = () => Number(ownEnv()['GODOT_CLI_OFFLINE_SHELL_MS'] ?? '') || 10_000

// Claude Code gives a server 30 s to start. A cold `nix develop` that asks the binary caches can
// outlast that, so the shell is entered offline first, capped (one try just after boot hung for the
// whole 30 s), and online only when the offline try fails.
export async function godotServerEnvironment(
  ws: Workspace,
  note: (line: string) => void,
): Promise<Record<string, string | undefined>> {
  const env = await shellEnvironment(ws, note)
  return { ...env, ...lspPin(ws, env) }
}

/**
 * Points the server's LSP tools at the port the checkout's open editor was given with --lsp-port (a
 * worktree's editor), since the toolkit's plugin publishes the editor setting's port, 6005, which
 * that editor never binds. An editor opened after the server starts is not seen: `mcp call` starts
 * a server per call, and a session reconnects its server.
 * @param ws - The checkout.
 * @param env - The environment it runs under.
 * @returns What it gives.
 */
function lspPin(
  ws: Workspace,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  if ((env['GODOT_MCP_LSP_PORT'] ?? '') !== '') return {}
  const port = editorLspPort(ws.root)
  return port === null ? {} : { GODOT_MCP_LSP_PORT: String(port) }
}

/**
 * The dev shell's environment for the Godot server, entered offline first, or the clean one.
 * @param ws - The checkout.
 * @param note - The note.
 * @returns The dev shell's environment for the Godot server, entered offline first, or the clean
 *   one.
 */
async function shellEnvironment(
  ws: Workspace,
  note: (line: string) => void,
): Promise<Record<string, string | undefined>> {
  if (!usesNix(ws)) {
    note('dev shell not needed')
    return cleanEnv()
  }
  const offline = await enterShell(ws, true, offlineCapMs())
  if ('env' in offline) {
    note('dev shell ready offline')
    return offline.env
  }
  note(`dev shell not ready offline (${offline.error}); entering it online`)
  const online = await enterShell(ws, false, 300_000)
  if ('env' in online) {
    note('dev shell ready online')
    return online.env
  }
  throw new ToolError('DEVSHELL_UNAVAILABLE', `Cannot enter the dev shell: ${online.error}`)
}
