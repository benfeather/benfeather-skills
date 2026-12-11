import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { alive, memoryPool, poolStatus, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { workspace } from '../../src/core/context.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { editorProject, editorWorktree } from '../support/editor-project.ts'
import {
  cli,
  type Fakes,
  humanEditor,
  procfs,
  recordedCalls,
  recordedServers,
} from '../support/fakes.ts'
import { defined, linuxNote, scratch } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

// All but three of these tests open an editor, which godot-cli finds in /proc (fixtures.ts), so the
// file skips where there is none (macOS)
beforeEach(({ skip }) => {
  skip(!procfs, linuxNote('/proc, where godot-cli finds open editors'))
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const project = (files: Readonly<Record<string, string>> = {}) =>
  editorProject((close) => {
    cleanup.push(close)
  }, files)

function godotLog(f: Readonly<Fakes>): string[] {
  return existsSync(f.godotLog) ? readFileSync(f.godotLog, 'utf8').trim().split('\n') : []
}

/**
 * The file or files a recorded call was for.
 * @param args - The arguments.
 * @returns The file or files a recorded call was for.
 */
function callTarget(args: Readonly<Record<string, unknown>>): string {
  const target = z
    .union([z.string(), z.array(z.string())])
    .parse(args['file_path'] ?? args['file_paths'] ?? '')
  return String(target)
}

it('restart closes an editor the human started, reopens it on its display and waits for its registration', async () => {
  const { root, f } = project()
  const human = await humanEditor(f, root, { DISPLAY: ':human', FAKE_TERM_DELAY: '1' })
  const result = cli(root, ['editor', 'restart', '--grace', '5', '--timeout', '20'], f.env())
  expect(result.error).toBeNull()
  const data = z
    .looseObject({
      closed: z.array(z.looseObject({ pid: z.number(), forced: z.boolean() })),
      registry: z.looseObject({ pid: z.number() }),
    })
    .parse(result.data)
  expect(data.closed).toEqual([{ pid: human, forced: false }])
  expect(alive(human)).toBe(false)
  expect(data.registry.pid).not.toBe(human)
  expect(alive(data.registry.pid)).toBe(true)
  expect(godotLog(f)).toContain(`editor ${data.registry.pid} :human`)
})

it('start returns once the editor has registered and answered a call; a second start leaves it be', () => {
  const { root, f } = project()
  const result = cli(root, ['editor', 'start', '--timeout', '20'], f.env())
  expect(result.error).toBeNull()
  const data = z
    .looseObject({ registry: z.looseObject({ pid: z.number() }), answered: z.number() })
    .parse(result.data)
  expect(alive(data.registry.pid)).toBe(true)
  expect(data.answered).toBe(1)
  expect(recordedCalls(f).map((c) => c.name)).toContain('editor_get_console')
  const again = cli(root, ['editor', 'start'], f.env())
  expect(again.data).toMatchObject({ running: true, pids: [data.registry.pid] })
})

it('an editor holds an engine slot and a drawn memory claim while it runs, given back once it closes', async () => {
  const { root, f } = project()
  const ws = workspace(root)
  const holding = (pool: ReturnType<typeof memoryPool>) =>
    poolStatus(pool)
      .holders.filter((h) => h.operation === 'editor')
      .filter((h) => h.stale !== true)
  const result = cli(root, ['editor', 'start', '--timeout', '20'], f.env())
  expect(result.error).toBeNull()
  expect(holding(godotPool(ws))).toHaveLength(1)
  expect(holding(memoryPool())).toHaveLength(1)
  expect(cli(root, ['editor', 'stop', '--main', '--grace', '5'], f.env()).error).toBeNull()
  await vi.waitFor(() => {
    expect(holding(godotPool(ws))).toEqual([])
  })
  expect(holding(memoryPool())).toEqual([])
})

it('start says the editor never answered, and that it still runs, rather than returning early', () => {
  const { root, f } = project()
  // The whole timeout runs out, since no call is ever answered; it outlasts the editor's
  // registration, which takes about 5 s on a starved CPU, so the error is the answer's.
  const result = cli(
    root,
    ['editor', 'start', '--timeout', '8'],
    f.env({ FAKE_FAIL: 'editor_get_console' }),
  )
  expect(result.error?.code).toBe('EDITOR_NOT_READY')
  expect(result.error?.message).toContain('still running')
  expect(
    z.looseObject({ tries: z.number() }).parse(defined(result.error).details).tries,
  ).toBeGreaterThan(0)
})

it('restart kills an editor that ignores the request to quit once its grace runs out, then gives the new one its whole timeout', async () => {
  const { root, f } = project()
  const human = await humanEditor(f, root, { FAKE_IGNORE_TERM: '1' })
  // Closing takes the grace and SIGTERM's 2 s, more than the whole timeout, which is the new
  // editor's own and outlasts its registration (about 5 s on a starved CPU).
  const result = cli(root, ['editor', 'restart', '--grace', '7', '--timeout', '8'], f.env())
  expect(result.error).toBeNull()
  expect(z.looseObject({ closed: z.array(z.unknown()) }).parse(result.data).closed).toEqual([
    { pid: human, forced: true },
  ])
})

it('a profile that keeps the editor to the main checkout refuses a worktree its editor', () => {
  const { root, f } = project()
  const wt = join(root, '.tmp/wt')
  Bun.spawnSync(['git', 'worktree', 'add', '-q', '-b', 'side', wt], { cwd: root })
  expect(cli(wt, ['editor', 'restart'], f.env()).error?.code).toBe('EDITOR_MAIN_CHECKOUT_ONLY')
  expect(cli(wt, ['editor', 'start'], f.env()).error?.code).toBe('EDITOR_MAIN_CHECKOUT_ONLY')
})

const worktree = (root: string, name: string) =>
  editorWorktree(root, name, (close) => {
    cleanup.push(close)
  })

// What editor start gives: its process, ports and display, and the registry entry it waited for.
const startedEditor = z.looseObject({
  started: z.looseObject({
    pid: z.number(),
    ports: z.looseObject({ debug: z.number(), dap: z.number(), lsp: z.number() }),
    display: z.string(),
  }),
  registry: z.looseObject({ pid: z.number() }),
})

it("a worktree's editor opens on a private display with ports of its own, and stop closes both", async () => {
  const { root, f } = project()
  const wt = worktree(root, 'side')
  // The main checkout's script doc cache, which the worktree's first editor starts from.
  mkdirSync(join(root, '.godot/editor'), { recursive: true })
  writeFileSync(join(root, '.godot/editor/editor_script_doc_cache.res'), 'docs')
  // In this process, so coverage sees the display and port code.
  const result = await inProcess(wt, 'editor start', { timeout: 20 }, f.env({ DISPLAY: ':human' }))
  expect(result.error).toBeNull()
  expect(readFileSync(join(wt, '.godot/editor/editor_script_doc_cache.res'), 'utf8')).toBe('docs')
  const { started, registry } = startedEditor.parse(result.data)
  // Never the human's display: the private Xvfb's, drawn with software Vulkan, as x11.
  expect(started.display).toMatch(/^:\d+$/u)
  expect(started.display).not.toBe(':human')
  expect(godotLog(f)).toContain(`editor ${registry.pid} ${started.display}`)
  const args = defined(godotLog(f).find((line) => line.startsWith(`args ${registry.pid} `)))
  expect(args).toContain('--display-driver x11')
  expect(args).toContain(`--debug-server tcp://127.0.0.1:${started.ports.debug}`)
  expect(args).toContain(`--dap-port ${started.ports.dap} --lsp-port ${started.ports.lsp}`)
  expect(started.ports.debug).toBeGreaterThanOrEqual(6600)
  // A restart reopens it on the same private display.
  const restarted = await inProcess(wt, 'editor restart', { timeout: 20, grace: 5 }, f.env())
  expect(restarted.error).toBeNull()
  const again = startedEditor.parse(restarted.data)
  expect(again.started.display).toBe(started.display)
  const stopped = await inProcess(wt, 'editor stop', { grace: 5 }, f.env())
  expect(stopped.error).toBeNull()
  expect(stopped.data).toMatchObject({
    closed: [{ pid: again.registry.pid, forced: false }],
    display: { stopped: true, name: 'editor-display' },
  })
  expect(alive(again.registry.pid)).toBe(false)
  // Asked to quit, so it saves its caches, rather than signalled.
  expect(recordedCalls(f)).toContainEqual({
    name: 'execute_code',
    args: { code: 'get_tree().quit()', channel: 'editor' },
  })
  expect(cli(wt, ['editor', 'status'], f.env()).data).toMatchObject({ pids: [], registry: [] })
}, 60_000)

/**
 * PATH without `tool` and with every other command kept: each folder holding it (on Ubuntu,
 * /usr/bin, with git and sh beside it) gives way to a folder in `into` of links to its other entries.
 * @param tool - The tool.
 * @param into - Where it goes.
 * @returns The text.
 */
function pathWithout(tool: string, into: string): string {
  return defined(ownEnv()['PATH'])
    .split(':')
    .map((dir, index) => {
      if (!existsSync(join(dir, tool))) return dir
      const links = join(into, String(index))
      mkdirSync(links)
      for (const entry of readdirSync(dir))
        if (entry !== tool) symlinkSync(join(dir, entry), join(links, entry))
      return links
    })
    .join(':')
}

it("a worktree's editor without Xvfb on PATH fails saying where Xvfb comes from", async () => {
  const { root, f } = project()
  const wt = worktree(root, 'side')
  const result = await inProcess(
    wt,
    'editor start',
    { timeout: 20 },
    f.env({ PATH: pathWithout('Xvfb', mkdtempSync(join(scratch, 'path-'))) }),
  )
  expect(result.error).toMatchObject({
    code: 'DISPLAY_UNAVAILABLE',
    message: expect.stringContaining('xorg-server'),
  })
  expect(godotLog(f)).toEqual([])
})

it("two worktrees' editors run at once, and each worktree's calls reach only its own", () => {
  const { root, f } = project()
  const [a, b] = [worktree(root, 'a'), worktree(root, 'b')]
  // Room for both editors' drawn claims on any machine.
  const env = f.env({ ENGINE_RUNTIME_MEMORY_BUDGET_GB: '64' })
  const startA = startedEditor.parse(cli(a, ['editor', 'start', '--timeout', '20'], env).data)
  const startB = startedEditor.parse(cli(b, ['editor', 'start', '--timeout', '20'], env).data)
  expect(startA.registry.pid).not.toBe(startB.registry.pid)
  expect(startA.started.display).not.toBe(startB.started.display)
  expect(startA.started.ports.debug).not.toBe(startB.started.ports.debug)
  for (const wt of [a, b]) {
    const registry = join(wt, '.tmp/godot-cli/data/godot-mcp-toolkit')
    expect(realpathSync(registry)).toBe(
      realpathSync(join(defined(f.env()['XDG_DATA_HOME']), 'godot-mcp-toolkit')),
    )
  }
  for (const [wt, other] of [
    [a, startB],
    [b, startA],
  ] as const) {
    const status = z
      .looseObject({ pids: z.array(z.number()) })
      .parse(cli(wt, ['editor', 'status'], f.env()).data)
    expect(status.pids).not.toContain(other.registry.pid)
  }
  const calls = join(f.dir, 'calls.json')
  writeFileSync(
    calls,
    JSON.stringify({
      calls: [{ name: 'script_check', arguments: { file_path: 'res://main.gd' } }],
    }),
  )
  expect(cli(a, ['mcp', 'call', '--input', calls], f.env()).error).toBeNull()
  expect(cli(b, ['mcp', 'call', '--input', calls], f.env()).error).toBeNull()
  const checks = recordedServers(f).filter((c) => c.name === 'script_check')
  expect(checks.map((c) => c.project)).toEqual([a, b])
  // Each server's LSP tools reach its own editor's --lsp-port, not the setting's 6005.
  expect(checks.map((c) => c.lsp)).toEqual([
    String(startA.started.ports.lsp),
    String(startB.started.ports.lsp),
  ])
}, 60_000)

it("editor stop leaves the main checkout's editor to its owner unless told", async () => {
  const { root, f } = project()
  const human = await humanEditor(f, root)
  expect(cli(root, ['editor', 'stop'], f.env()).error?.code).toBe('EDITOR_MAIN_CHECKOUT')
  expect(alive(human)).toBe(true)
  const stopped = cli(root, ['editor', 'stop', '--main', '--grace', '5'], f.env())
  expect(stopped.data).toMatchObject({ closed: [{ pid: human, forced: false }] })
})

it('editor refresh rescans the changed paths, then waits for every imported class_name', async () => {
  const { root, f } = project({
    'game/a.gd': 'class_name Alpha\nextends Node\n',
    'tests/.gdignore': '',
    'tests/t.gd': 'class_name Hidden\nextends Node\n',
  })
  await humanEditor(f, root)
  const result = cli(
    root,
    ['editor', 'refresh', 'game/a.gd', '--class-wait', '5'],
    f.env({ FAKE_CLASSES: 'Alpha=game/a.gd' }),
  )
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ classes: 1, paths: ['game/a.gd'] })
  const calls = recordedCalls(f).filter((c) => c.name !== 'discover_tools')
  expect(calls).toEqual([
    { name: 'extensions_refresh', args: {} },
    { name: 'editor_refresh', args: { file_paths: ['res://game/a.gd'] } },
    { name: 'editor_wait_for_idle', args: { timeout_ms: 30000 } },
  ])
  // Each server start logs its timed steps and the server's own stderr.
  const log = readFileSync(join(root, '.tmp/logs/mcp.log'), 'utf8')
  for (const step of ['starting', 'dev shell not needed', 'server started', 'fake server ready'])
    expect(log).toContain(step)
})

it('editor refresh names each class the cache still lacks after its wait', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name Alpha\nextends Node\n' })
  await humanEditor(f, root)
  const result = cli(root, ['editor', 'refresh', '--class-wait', '1'], f.env({ FAKE_CLASSES: '' }))
  expect(result.error?.code).toBe('CLASS_CACHE_INCOMPLETE')
  expect(result.error?.details).toMatchObject({ stale: ['Alpha'] })
  expect(recordedCalls(f).find((c) => c.name === 'editor_refresh')?.args).toEqual({})
})

it('editor refresh without an open editor says to import instead', () => {
  const { root, f } = project()
  expect(cli(root, ['editor', 'refresh'], f.env()).error?.code).toBe('EDITOR_NOT_RUNNING')
})

it('script-write pushes several scripts one at a time, a new class_name first', async () => {
  const { root, f } = project({
    'game/old.gd': 'extends Node\n',
    '.tmp/stage/old.gd': 'extends Node2D\n',
    '.tmp/stage/new.gd': 'class_name Fresh\nextends Node\n',
  })
  await humanEditor(f, root)
  const args = ['.tmp/stage/old.gd', 'game/old.gd', '.tmp/stage/new.gd', 'res://game/new.gd']
  const result = cli(root, ['mcp', 'script-write', ...args], f.env())
  expect(result.error).toBeNull()
  const calls = recordedCalls(f)
    .filter((c) => c.name !== 'discover_tools')
    .map((c) => `${c.name} ${callTarget(c.args)}`)
  const each = (path: string) => [
    `script_write ${path}`,
    `editor_refresh ${path}`,
    'editor_wait_for_idle ',
    `script_check ${path}`,
  ]
  expect(calls).toEqual([...each('res://game/new.gd'), ...each('res://game/old.gd')])
})

it('script-write stops at the first call that fails, before writing the next script', async () => {
  const { root, f } = project({ '.tmp/a.gd': 'extends Node\n', '.tmp/b.gd': 'extends Node\n' })
  await humanEditor(f, root)
  const result = cli(
    root,
    ['mcp', 'script-write', '.tmp/a.gd', 'game/a.gd', '.tmp/b.gd', 'game/b.gd'],
    f.env({ FAKE_FAIL: 'script_check' }),
  )
  expect(result.error?.code).toBe('MCP_TOOL_FAILED')
  expect(recordedCalls(f).filter((c) => c.name === 'script_write')).toHaveLength(1)
  expect(cli(root, ['mcp', 'script-write', '.tmp/a.gd'], f.env()).error?.code).toBe(
    'INVALID_ARGUMENT',
  )
})

it('the Godot server gives up on an offline dev shell after its cap and enters it online', async () => {
  const { root, f } = project()
  // The profile asks for Nix; the fake one hangs offline and answers online.
  writeFileSync(
    join(root, 'godot-cli.json'),
    JSON.stringify({ version: 1, devShell: 'nix', editor: { mainCheckoutOnly: true } }),
  )
  await humanEditor(f, root)
  // The cap is 10 s; a second keeps the test short.
  const env = f.env({ PATH: `${f.bin}:${ownEnv()['PATH']}`, GODOT_CLI_OFFLINE_SHELL_MS: '1000' })
  const calls = join(f.dir, 'calls.json')
  writeFileSync(calls, JSON.stringify({ calls: [{ name: 'editor_get_console' }] }))
  const started = Date.now()
  expect(cli(root, ['mcp', 'call', '--input', calls], env).error).toBeNull()
  expect(Date.now() - started).toBeLessThan(15_000)
  const log = readFileSync(join(root, '.tmp/logs/mcp.log'), 'utf8')
  expect(log).toContain('dev shell not ready offline (took over 1 s); entering it online')
  expect(log).toContain('dev shell ready online')
  expect(recordedCalls(f).map((c) => c.name)).toContain('editor_get_console')
}, 40_000)
