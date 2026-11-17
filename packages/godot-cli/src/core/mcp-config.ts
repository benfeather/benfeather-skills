import { accessSync, constants, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { toolRoot } from './config.ts'
import { atomicJson, localPath, readJson, ToolError, type Workspace } from './context.ts'

function record(value: unknown): Record<string, unknown> {
  if (value === undefined) return {}
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new ToolError('MCP_CONFIG_INVALID', 'MCP host configuration must be an object.')
  return value as Record<string, unknown>
}

function mergeServers(path: string, key: string, servers: Readonly<Record<string, unknown>>): void {
  const existing = existsSync(path) ? record(readJson<unknown>(path)) : {}
  // Preserve host settings and servers owned by the project or user.
  atomicJson(path, { ...existing, [key]: { ...servers, ...record(existing[key]) } })
}

interface Server {
  readonly command: string
  readonly args: readonly string[]
}

function codexConfig(
  ws: Workspace,
  servers: Readonly<Record<string, Server>>,
): { status: string; file?: string } {
  const directory = join(ws.root, '.codex')
  if (!existsSync(directory)) return { status: 'not detected' }
  try {
    accessSync(directory, constants.W_OK)
  } catch {
    return { status: 'managed directory is read-only' }
  }
  const path = localPath(ws, '.codex/config.toml')
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const existing = record(record(Bun.TOML.parse(text))['mcp_servers'])
  const sections = Object.entries(servers)
    .filter(([name]) => !Object.hasOwn(existing, name))
    .map(
      ([name, server]) =>
        `[mcp_servers.${name}]\ncommand = ${JSON.stringify(server.command)}\nargs = ${JSON.stringify(server.args)}\ncwd = ${JSON.stringify(ws.root)}\n`,
    )
  if (sections.length === 0) return { status: 'already registered' }
  writeFileSync(path, `${text.trimEnd()}\n\n${sections.join('\n')}`.trimStart())
  return { status: 'configured (trusted project required)', file: path }
}

export function configureMcpHosts(ws: Workspace): {
  hosts: Record<string, string>
  files: string[]
} {
  // Absolute commands also work for hosts that do not launch in the project's cwd.
  // The CLI --project binding prevents an editor/server from targeting a sibling checkout.
  const command = join(toolRoot, 'dev')
  // Fallow and Blender are left out: the agents that use them start them inline.
  const servers = {
    'godot-dev': { command, args: ['--project', ws.root, 'mcp', 'serve', 'repo'] },
  }
  const result: Record<string, string> = {}
  const files: string[] = []
  const mcp = localPath(ws, '.mcp.json')
  mergeServers(mcp, 'mcpServers', servers)
  result['.mcp.json'] = 'configured'
  result['.vscode/mcp.json'] = 'uses shared .mcp.json; existing VS Code configuration preserved'
  files.push(mcp)
  if (existsSync(join(ws.root, '.cursor'))) {
    const path = localPath(ws, '.cursor/mcp.json')
    mergeServers(path, 'mcpServers', servers)
    result['.cursor/mcp.json'] = 'configured'
    files.push(path)
  }
  const codex = codexConfig(ws, servers)
  result['codex'] = codex.status
  if (codex.file !== undefined) files.push(codex.file)
  return { hosts: result, files }
}
