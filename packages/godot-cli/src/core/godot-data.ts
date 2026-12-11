import { existsSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

/**
 * The private environment for an agent's Godot user data.
 * @param ws - The checkout.
 * @returns The private environment for an agent's Godot user data.
 */
export function godotDataEnvironment(ws: Workspace): Record<string, string> {
  return process.platform === 'darwin'
    ? { HOME: join(ws.state, 'home') }
    : { XDG_DATA_HOME: join(ws.state, 'data') }
}

/**
 * The root that Godot and the editor bridge derive from their environment.
 * @param env - The environment it runs under.
 * @returns The root that Godot and the editor bridge derive from their environment.
 */
export function godotDataRoot(env: Readonly<Record<string, string | undefined>>): string {
  const home = env['HOME'] ?? homedir()
  return process.platform === 'darwin'
    ? join(home, 'Library/Application Support')
    : (env['XDG_DATA_HOME'] ?? join(home, '.local/share'))
}

/**
 * Shares the editor discovery registry with its server while keeping Godot's data private.
 * @param ws - The checkout.
 * @param env - The environment it runs under.
 * @returns What it gives.
 */
export function worktreeEditorEnvironment(
  ws: Workspace,
  env: Readonly<Record<string, string>>,
): Record<string, string> {
  const privateEnv = godotDataEnvironment(ws)
  const root = godotDataRoot(privateEnv)
  const registry = join(godotDataRoot(env), 'godot-mcp-toolkit')
  const link = join(root, 'godot-mcp-toolkit')
  mkdirSync(registry, { recursive: true })
  mkdirSync(root, { recursive: true })
  try {
    symlinkSync(registry, link, 'dir')
  } catch (error) {
    if (!existsSync(link) || realpathSync(link) !== realpathSync(registry)) throw error
  }
  return { ...env, ...privateEnv }
}
