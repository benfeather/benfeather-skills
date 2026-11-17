import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { workspace } from '../src/core/context.ts'
import { configureMcpHosts } from '../src/core/mcp-config.ts'

const directories: string[] = []
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('MCP registration preserves VS Code-only servers without adding duplicate registrations', () => {
  const root = mkdtempSync(join(tmpdir(), 'godot-dev-mcp-config-'))
  directories.push(root)
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  mkdirSync(join(root, '.vscode'))
  const path = join(root, '.vscode/mcp.json')
  const existing = '{ "servers": { "custom": { "command": "existing" } }, "inputs": [] }\n'
  writeFileSync(path, existing)
  const installed = configureMcpHosts(workspace(root))
  expect(readFileSync(path, 'utf8')).toBe(existing)
  expect(installed.files).not.toContain(path)
  const shared = JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8')) as {
    mcpServers: Record<string, unknown>
  }
  expect(Object.keys(shared.mcpServers).toSorted()).toEqual(['godot-dev'])
})
