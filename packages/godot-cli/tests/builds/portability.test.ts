import '../../src/registry.ts'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { provenance } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { exportPresets } from '../../src/builds/builds.ts'
import { config, projectConfigSchema, toolRoot } from '../../src/core/config.ts'
import { workspace } from '../../src/core/context.ts'
import { execute, operations } from '../../src/core/operations.ts'
import { scenarioWorker, type ScenarioWork } from '../../src/scenario/copies.ts'
import { defined, scratch } from '../support/fixtures.ts'

/** Writes `value` to `path` as JSON, making its folder. */
function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

const directories: string[] = []
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function game() {
  mkdirSync(scratch, { recursive: true })
  const root = mkdtempSync(join(scratch, 'portable-'))
  directories.push(root)
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  return root
}
/**
 * Serves a godot-dev MCP server through the MCP worker for one request; returns its exit and
 * output.
 */
async function serveMcp(
  root: string,
  server: string,
  request: Readonly<Record<string, unknown>>,
): Promise<{ exitCode: number; stderr: string; output: string }> {
  const requestPath = join(root, 'request.json')
  const output = join(root, 'result.json')
  writeJson(requestPath, {
    command: process.execPath,
    args: [join(toolRoot, 'src/cli.ts'), '--project', root, 'mcp', 'serve', server],
    cwd: root,
    groups: [],
    ...request,
  })
  const child = Bun.spawn(
    [process.execPath, join(toolRoot, 'src/workers/mcp.ts'), requestPath, output],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const stderr = await new Response(child.stderr).text()
  return { exitCode: await child.exited, stderr, output }
}
/** Whether an operation is one the MCP server publishes: not the hook, nor a fixture's. */
function isPublished(name: string): boolean {
  return name !== 'hook' && !name.startsWith('fixture ')
}

it('a game without Git, a package, Nix or a profile uses portable defaults', async () => {
  const root = game(),
    ws = workspace(root)
  expect(ws.hasGit).toBe(false)
  expect(ws.isWorktree).toBe(false)
  expect(config(ws).format.gdscript).toEqual(['gdformat'])
  expect(config(ws).scenarios).toBeUndefined()
  expect(config(ws).policies.creditsFile).toBeUndefined()
  expect(config(ws).extensions).toEqual([])
  expect((await execute('scenario list', {}, root)).data).toEqual({})
  expect((await execute('hooks install', {}, root)).data).toMatchObject({ installed: false })
  const before = provenance(ws)
  writeFileSync(join(root, 'new.gd'), 'extends Node\n')
  expect(provenance(ws)).not.toEqual(before)
})
it('profiles reject typos and expose the same schema used by config loading', () => {
  const root = game()
  writeJson(join(root, 'godot-dev.json'), { scenes: 'wrong-field' })
  expect(() => config(workspace(root), true)).toThrow('schema')
  writeJson(join(root, 'godot-dev.json'), { tests: { suffix: 4 } })
  expect(() => config(workspace(root))).toThrow('schema')
  expect(projectConfigSchema.safeParse({ version: 2 }).success).toBe(false)
})
it("a key this toolkit doesn't know is ignored with a warning, and fails a strict load", () => {
  const root = game()
  writeJson(join(root, 'godot-dev.json'), {
    tests: { suffix: '_spec.gd', laterKey: 1 },
    newer: true,
  })
  const warnings: string[] = []
  const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => {
    warnings.push(line)
  })
  try {
    expect(config(workspace(root)).tests.suffix).toBe('_spec.gd')
    expect(config(workspace(root)).tests.suffix).toBe('_spec.gd')
  } finally {
    spy.mockRestore()
  }
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('ignoring tests.laterKey, newer')
  expect(() => config(workspace(root), true)).toThrow('schema')
})
it('initialization is explicit and refuses to overwrite project configuration', async () => {
  const root = game()
  expect((await execute('init', {}, root)).ok).toBe(true)
  expect((await execute('init', {}, root)).error?.code).toBe('DESTINATION_EXISTS')
})
it('literal arguments after -- retain CLI-global names', async () => {
  const root = game()
  const child = Bun.spawn(
    [
      process.execPath,
      join(toolRoot, 'src/cli.ts'),
      '--project',
      root,
      'process',
      'start',
      'literal',
      '--json',
      '--',
      process.execPath,
      '-e',
      'console.log(process.argv.slice(1))',
      '--json',
      '--quiet',
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  const response = JSON.parse(await new Response(child.stdout).text()) as {
    data: { command: string[] }
  }
  expect(await child.exited).toBe(0)
  expect(response.data.command.slice(-2)).toEqual(['--json', '--quiet'])
  await execute('process stop', { name: 'literal' }, root)
})
it('repo MCP publishes schemas and executes the same JSON result contracts', async () => {
  const root = game()
  writeFileSync(
    join(root, 'extension.ts'),
    `import { define, z } from 'godot-dev'; define({ name: 'fixture echo', description: 'Project extension fixture', schema: z.object({ text: z.string() }).strict(), handler: (_ctx, input) => input.text })`,
  )
  writeJson(join(root, 'godot-dev.json'), { extensions: ['extension.ts'] })
  const { exitCode, stderr, output } = await serveMcp(root, 'repo', {
    list: true,
    calls: [
      { name: 'godot_dev_scenario_list', arguments: {} },
      { name: 'godot_dev_fixture_echo', arguments: { text: 'shared contract' } },
    ],
  })
  expect({ exitCode, stderr }).toMatchObject({ exitCode: 0 })
  const response = JSON.parse(readFileSync(output, 'utf8')) as {
    tools: {
      tools: {
        name: string
        outputSchema?: unknown
        inputSchema: { additionalProperties: boolean }
      }[]
    }
    results: { result: { structuredContent: unknown; isError: boolean } }[]
  }
  expect(
    response.tools.tools.find((tool) => tool.name === 'godot_dev_doctor')?.outputSchema,
  ).toBeDefined()
  expect(defined(response.results[0]).result.structuredContent).toMatchObject({
    version: 1,
    ok: true,
    operation: 'scenario list',
    data: {},
  })
  expect(defined(response.results[0]).result.isError).toBe(false)
  expect(defined(response.results[1]).result.structuredContent).toMatchObject({
    ok: true,
    data: 'shared contract',
  })
  const published = new Set(response.tools.tools.map((tool) => tool.name))
  const unpublished = [...operations.keys()]
    .filter((name) => isPublished(name))
    .filter((name) => !published.has(`godot_dev_${name.replaceAll(' ', '_')}`))
  expect(unpublished).toEqual([])
  for (const tool of response.tools.tools) expect(tool.inputSchema.additionalProperties).toBe(false)
})

it('export names and outputs come from the Godot preset file', () => {
  expect(
    exportPresets(
      '[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\nexport_path="../build/my_game.exe"\n[preset.0.options]\nname="not a preset"\n[preset.1]\nname="Browser"\nplatform="Web"\n',
    ),
  ).toEqual([
    { name: 'Windows Desktop', file: 'my_game.exe' },
    { name: 'Browser', file: 'game.html' },
  ])
})
it('scenario supervision preserves per-copy diagnostics on compile failure', async () => {
  const root = game()
  const executable = join(root, 'fake-engine')
  writeFileSync(
    executable,
    `#!${process.execPath}\nconsole.log('SCRIPT ERROR: Parse Error: fixture');process.exit(1)\n`,
  )
  chmodSync(executable, 0o755)
  const directory = join(root, '.tmp/scenario')
  mkdirSync(directory, { recursive: true })
  const work: ScenarioWork = {
    executable,
    godotArgs: [],
    project: root,
    network: defined(
      projectConfigSchema.parse({
        scenarios: { manifest: 'recipes.json', runner: 'driver.gd' },
      }).scenarios,
    ),
    recipe: {
      script: 'case.gd',
      args: [],
      alone: false,
      early: 0,
      late: null,
      lateWait: 1,
      covers: [],
    },
    args: [],
    directory,
    port: 25000,
    // The deadline every copy ends by: far above the fake's instant exit, so load only slows it.
    timeout: 60,
    render: 'headless',
  }
  const result = (await scenarioWorker(work, process.env, new AbortController().signal)) as {
    copies: { ok: boolean; errors: string[] }[]
    error?: string
  }
  expect(result.copies[0]?.ok).toBe(false)
  expect(result.copies[0]?.errors[0]).toContain('Parse Error')
  expect(result.error).toBeDefined()
  expect(readFileSync(join(directory, 'host.log'), 'utf8')).toContain('fixture')
})

it('MCP rejects unknown input properties before running a handler', async () => {
  const root = game()
  const { exitCode, output } = await serveMcp(root, 'repo', {
    calls: [{ name: 'godot_dev_scenario_list', arguments: { typo: true } }],
  })
  expect(exitCode).not.toBe(0)
  const response = JSON.parse(readFileSync(output, 'utf8')) as {
    ok: boolean
    results: { result: { isError: boolean } }[]
  }
  expect(response.ok).toBe(false)
  expect(defined(response.results[0]).result.isError).toBe(true)
  expect(existsSync(join(root, '.tmp/godot-dev/jobs'))).toBe(false)
})

it('MCP registration merges host settings, binds the project, and is idempotent', async () => {
  const root = game()
  for (const name of ['.claude', '.vscode', '.cursor', '.codex']) mkdirSync(join(root, name))
  writeJson(join(root, '.mcp.json'), {
    mcpServers: { custom: { command: 'existing' } },
    customSetting: true,
  })
  const claudeSettings = { enableAllProjectMcpServers: true, customSetting: 'retained' }
  writeJson(join(root, '.claude/settings.json'), claudeSettings)
  writeFileSync(join(root, '.codex/config.toml'), 'model = "existing"\n')
  expect((await execute('mcp install', {}, root)).ok).toBe(true)
  const before = readFileSync(join(root, '.mcp.json'), 'utf8')
  expect((await execute('mcp install', {}, root)).ok).toBe(true)
  expect(readFileSync(join(root, '.mcp.json'), 'utf8')).toBe(before)
  const config = JSON.parse(before) as {
    customSetting: boolean
    mcpServers: Record<string, { command: string; args: string[] }>
  }
  expect(config.customSetting).toBe(true)
  expect(defined(config.mcpServers['custom']).command).toBe('existing')
  expect(defined(config.mcpServers['godot-dev']).args).toEqual([
    '--project',
    root,
    'mcp',
    'serve',
    'repo',
  ])
  // Project servers are enabled by the host's settings, so registration leaves them alone.
  expect(JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'))).toEqual(
    claudeSettings,
  )
  const codex = Bun.TOML.parse(readFileSync(join(root, '.codex/config.toml'), 'utf8')) as {
    model: string
    mcp_servers: Record<string, { args: string[] }>
  }
  expect(codex.model).toBe('existing')
  expect(defined(codex.mcp_servers['godot-dev']).args).toEqual([
    '--project',
    root,
    'mcp',
    'serve',
    'repo',
  ])
  expect(readFileSync(join(root, '.cursor/mcp.json'), 'utf8')).toContain('godot-dev')
  expect(existsSync(join(root, '.vscode/mcp.json'))).toBe(false)
})
