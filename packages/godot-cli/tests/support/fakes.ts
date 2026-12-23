// Stand-ins for the Godot editor, its MCP server and Nix, for tests of the editor paths that must
// never reach the human's editor: each lives in a folder of its own under .tmp/tool_tests/, and
// every registry entry goes under a private XDG_DATA_HOME.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { cleanEnv, type Result, ownEnv } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { checkoutEditors } from '../../src/core/editors.ts'
import { processTable } from '../../src/core/process-table.ts'
import { releaseXvfb } from '../../src/engine/xvfb.ts'
import { cliPath, scratch, until } from './fixtures.ts'
import { resultShape } from './shapes.ts'

// Nix's build sandbox has no /usr/bin/env, so the fakes name bash by its path.
const shell = Bun.which('bash') ?? '/bin/bash'

const fakeBridge = fileURLToPath(import.meta.resolve('./fake-bridge.ts'))

const fakeGodot = `#!${shell}
# A stand-in Godot: --version, a headless import (--quit), and an editor that registers in
# $XDG_DATA_HOME's MCP registry and runs until it is stopped.
if [ "\${1:-}" = --version ]; then echo 4.7.0.stable.fake; exit 0; fi
# Rerun under the name godot, so the editor scan recognises the command line.
if [ -z "\${FAKE_GODOT_INNER:-}" ]; then FAKE_GODOT_INNER=1 exec -a godot bash "$0" "$@"; fi
log=\${FAKE_GODOT_LOG:-/dev/null}
path=.
args=("$@")
for ((i = 0; i < \${#args[@]}; i++)); do [ "\${args[i]}" = --path ] && path=\${args[i + 1]}; done
case " $* " in *" --quit "*) mkdir -p "$path/.godot"; echo import >>"$log"; exit 0 ;; esac
root=$(cd "$path" && pwd -P)
entries=$XDG_DATA_HOME/godot-mcp-toolkit/entries
mkdir -p "$entries"
entry=$entries/fake-$$.json
key=$root
# FAKE_MAC: the toolkit lowercases a checkout's path on macOS.
if [ -n "\${FAKE_MAC:-}" ]; then key=$(printf %s "$root" | tr '[:upper:]' '[:lower:]'); fi
# FAKE_RENDERER is the line a real one prints as it opens its renderer, before it registers.
if [ -n "\${FAKE_RENDERER:-}" ]; then echo "$FAKE_RENDERER"; fi
"${process.execPath}" "${fakeBridge}" "$key" $$ "$entry" </dev/null >/dev/null 2>&1 &
echo "editor $$ \${DISPLAY:-none}" >>"$log"
echo "args $$ $*" >>"$log"
echo "driver $$ \${VK_DRIVER_FILES:-none}" >>"$log"
# FAKE_START_CLASSES (Class=path pairs, comma-separated) is the class cache an editor writes as it
# opens, as a real one rebuilds its cache from the scripts on disk.
if [ -n "\${FAKE_START_CLASSES:-}" ]; then
  list=""
  IFS=, read -ra pairs <<<"$FAKE_START_CLASSES"
  for pair in "\${pairs[@]}"; do list+='{ "class": &"'"\${pair%%=*}"'", "path": "res://'"\${pair#*=}"'" }, '; done
  mkdir -p "$root/.godot"
  echo "list=[\${list}]" >"$root/.godot/global_script_class_cache.cfg"
fi
if [ -n "\${FAKE_IGNORE_TERM:-}" ]; then trap '' TERM; else
  # FAKE_RESPAWN: a launcher that opens the editor again as it closes, once.
  trap 'sleep "\${FAKE_TERM_DELAY:-0}"; rm -f "$entry"; [ -z "\${FAKE_RESPAWN:-}" ] || FAKE_RESPAWN= FAKE_GODOT_INNER= "$0" "\${args[@]}" >/dev/null 2>&1 & exit 0' TERM
fi
while :; do sleep 0.1; done
`

// Records each call as a JSON line; editor_wait_for_idle writes the class cache FAKE_CLASSES names,
// as comma-separated Class=path pairs, and copies FAKE_IMPORTS's files into the import cache; an execute_code quit sends the project's editors SIGTERM.
// The tool FAKE_THROW names throws (an error result), FAKE_AUTH_ONCE's first call is dropped in the
// auth handshake, FAKE_HANG's never answers, and FAKE_LATE's is registered a moment after it connects.
const fakeServer = `import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { McpServer } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/mcp.js')}'
import { StdioServerTransport } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/stdio.js')}'
import { z } from '${import.meta.resolve('zod')}'

const project = process.env.GODOT_MCP_PROJECT_PATH
const server = new McpServer({ name: 'fake-godot', version: '1.0.0' })
const shape = {
  request: z.array(z.string()).optional(),
  file_paths: z.array(z.string()).optional(),
  file_path: z.string().optional(),
  content: z.string().optional(),
  timeout_ms: z.number().optional(),
  limit: z.number().optional(),
  code: z.string().optional(),
  channel: z.string().optional(),
}
const tools = ['discover_tools', 'extensions_refresh', 'editor_refresh', 'editor_wait_for_idle',
  'script_write', 'script_check', 'editor_get_console', 'execute_code']
const entries = process.env.XDG_DATA_HOME + '/godot-mcp-toolkit/entries'
const key = process.env.FAKE_MAC ? project?.toLowerCase() : project
function quitEditors() {
  for (const name of readdirSync(entries)) {
    const entry = JSON.parse(readFileSync(entries + '/' + name, 'utf8'))
    if (entry._key === key) process.kill(entry.pid, 'SIGTERM')
  }
}
const dropped = new Set()
const register = (name) =>
  server.registerTool(name, { description: name, inputSchema: shape }, async (args) => {
    appendFileSync(process.env.FAKE_MCP_LOG, JSON.stringify({ name, args, project, lsp: process.env.GODOT_MCP_LSP_PORT ?? null }) + '\\n')
    if (name === 'execute_code' && args.code === 'get_tree().quit()') quitEditors()
    if (name === process.env.FAKE_THROW) throw new Error(name + ' broke')
    if (name === process.env.FAKE_HANG) await new Promise(() => {})
    if (name === process.env.FAKE_AUTH_ONCE && !dropped.has(name)) {
      dropped.add(name)
      return { content: [{ type: 'text', text: '{"ok":false,"code":"AUTH_FAILED"}' }] }
    }
    if (name === 'editor_wait_for_idle' && process.env.FAKE_IMPORTS !== undefined)
      cpSync(process.env.FAKE_IMPORTS, project + '/.godot/imported', { recursive: true })
    if (name === 'editor_wait_for_idle' && process.env.FAKE_CLASSES !== undefined) {
      mkdirSync(project + '/.godot', { recursive: true })
      const classes = process.env.FAKE_CLASSES.split(',').filter(Boolean)
      writeFileSync(project + '/.godot/global_script_class_cache.cfg',
        'list=[' + classes.map((c) => c.split('=')).map(([c, p]) => '{ "class": &"' + c + '", "path": "res://' + p + '" }').join(', ') + ']\\n')
    }
    return { content: [{ type: 'text', text: JSON.stringify({ success: name !== process.env.FAKE_FAIL }) }] }
  })
for (const name of tools) if (name !== process.env.FAKE_LATE) register(name)
console.error('fake server ready')
await server.connect(new StdioServerTransport())
if (process.env.FAKE_LATE !== undefined) setTimeout(() => register(process.env.FAKE_LATE), 300)
`

// A stand-in Xvfb: prints the display it is started on to its -displayfd (1), then runs until it is
// stopped or the process that started it ends, so a test's killed launcher takes it along.
const fakeXvfb = `#!${shell}
echo "\${1#:}"
trap 'exit 0' TERM
while kill -0 "$PPID" 2>/dev/null; do sleep 0.1; done
`

// Hangs offline, so the cap is what ends that try, unless FAKE_NIX_OFFLINE_OK; online it prints the
// environment it runs with, unless FAKE_NIX_FAILS.
const fakeNix = `#!${shell}
[ -z "\${FAKE_NIX_FAILS:-}" ] || { echo 'no such flake' >&2; exit 1; }
case " $* " in *" --offline "*) [ -n "\${FAKE_NIX_OFFLINE_OK:-}" ] || { sleep "\${FAKE_NIX_OFFLINE_SLEEP:-60}"; exit 1; } ;; esac
while [ "$#" -gt 0 ] && [ "$1" != --command ]; do shift; done
shift
exec "$@"
`

export interface Fakes {
  readonly dir: string
  readonly godot: string
  readonly server: string
  readonly bin: string
  readonly registry: string
  readonly godotLog: string
  readonly mcpLog: string
  readonly env: (extra?: Readonly<Record<string, string>>) => Record<string, string | undefined>
  readonly close: () => void
}

/**
 * Writes `text` to `path`, with `mode`.
 * @param path - The path.
 * @param text - The text.
 * @param mode - The mode.
 */
function write(path: string, text: string, mode = 0o644): void {
  writeFileSync(path, text)
  chmodSync(path, mode)
}

/**
 * A folder holding a fake godot, nix and MCP server, and the environment that selects them.
 * @returns A folder holding a fake godot, nix and MCP server, and the environment that selects
 *   them.
 */
export function fakes(): Fakes {
  mkdirSync(scratch, { recursive: true })
  const dir = mkdtempSync(join(scratch, 'fakes-'))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  write(join(bin, 'godot'), fakeGodot, 0o755)
  write(join(bin, 'nix'), fakeNix, 0o755)
  // Xvfb has a folder of its own, on every fake environment's PATH; nix is only on a test's own.
  mkdirSync(join(dir, 'xbin'))
  write(join(dir, 'xbin/Xvfb'), fakeXvfb, 0o755)
  write(join(dir, 'lvp_icd.json'), '{}')
  write(join(dir, 'gpu_icd.json'), '{}')
  write(join(dir, 'server.mjs'), fakeServer)
  const mac = process.platform === 'darwin'
  const data = join(dir, mac ? 'Library/Application Support' : 'data')
  const f: Fakes = {
    dir,
    bin,
    godot: join(bin, 'godot'),
    server: join(dir, 'server.mjs'),
    registry: join(data, 'godot-mcp-toolkit/entries'),
    godotLog: join(dir, 'godot.log'),
    mcpLog: join(dir, 'mcp.log'),
    env: (extra = {}) => {
      const env = cleanEnv({
        GODOT: f.godot,
        XDG_DATA_HOME: data,
        ...(mac ? { HOME: dir, FAKE_MAC: '1' } : {}),
        GODOT_CLI_GODOT_MCP_SERVER: f.server,
        FAKE_GODOT_LOG: f.godotLog,
        FAKE_MCP_LOG: f.mcpLog,
        GODOT_CLI_VULKAN_SOFTWARE: join(dir, 'lvp_icd.json'),
        GODOT_CLI_VULKAN_GPU: join(dir, 'gpu_icd.json'),
        PATH: `${join(dir, 'xbin')}:${ownEnv()['PATH'] ?? ''}`,
      })
      delete env['IN_NIX_SHELL']
      delete env['GODOT_CLI_SHELL']
      delete env['GODOT_CLI_NO_NIX']
      delete env['ENGINE_RUNTIME_JOB_DIR']
      // The fakes are bash scripts: a host's BASH_ENV runs in each, and may unset a fake DISPLAY.
      delete env['BASH_ENV']
      // The test's own admission, never one this process runs inside; `extra` may name one.
      delete env['ENGINE_RUNTIME_ADMISSION']
      return { ...env, ...extra }
    },
    close: () => {
      stopNaming(dir)
      rmSync(dir, { recursive: true, force: true })
    },
  }
  return f
}

/**
 * Runs the CLI in a checkout with --json and returns its result.
 * @param cwd - The folder it runs in.
 * @param args - The arguments.
 * @param env - The environment it runs under.
 * @returns The result.
 */
export function cli(
  cwd: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Result {
  const proc = Bun.spawnSync(['bun', cliPath, '--json', ...args], {
    cwd,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const text = proc.stdout.toString().trim().split('\n').at(-1) ?? ''
  try {
    return resultShape.parse(JSON.parse(text))
  } catch {
    throw new Error(
      `No JSON result from ${args.join(' ')}:\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
    )
  }
}

/**
 * Starts the fake editor on a checkout as a human would, from a shell in its folder.
 * @param f - The fixture.
 * @param root - The root folder.
 * @param extra - The extra.
 * @returns The number.
 */
export function humanEditor(
  f: Fakes,
  root: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<number> {
  const before = new Set(checkoutEditors(root))
  Bun.spawn([f.godot, '--editor', '--path', '.'], {
    cwd: root,
    env: f.env(extra),
    stdio: ['ignore', 'ignore', 'ignore'],
  })
  return until(() => {
    const pid = checkoutEditors(root).find((p) => !before.has(p))
    return pid !== undefined && existsSync(join(f.registry, `fake-${pid}.json`)) && pid
  })
}

/**
 * Kills a process, or a group by its negated leader, that may already have ended.
 * @param pid - The process.
 */
function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    /* Already gone. */
  }
}

/**
 * Kills each process whose command line names a folder of the fakes', and what one starts as it is
 * killed. An editor its launcher reopened is no editor to checkoutEditors until it has rerun itself
 * under the name godot, but its command line names the folder throughout.
 * @param dir - The folder.
 */
function stopNaming(dir: string): void {
  for (let look = 0; look < 100; look += 1) {
    const left = processTable()?.filter(({ command }) => command.some((word) => word.includes(dir)))
    if (left === undefined || left.length === 0) return
    for (const { pid } of left) kill(pid)
    Bun.sleepSync(5)
  }
}

/**
 * Kills each shell that keeps a started editor's grants held (engine-runtime's keep-held) in this
 * test's own pools (support/pools.ts): left alone, it ends up to 5 s after its editor.
 */
function stopKeepers(): void {
  const pools = ownEnv()['ENGINE_RUNTIME_STATE_DIR']
  if (pools === undefined || pools === '') return
  for (const { pid, command } of processTable() ?? [])
    if (command.includes('keep-held') && command.some((word) => word.startsWith(pools))) kill(-pid)
}

/**
 * Kills every editor on the checkout and the toolkit's own editor launcher and display there, with
 * what keeps their grants.
 * @param root - The root folder.
 */
export function stopEditors(root: string): void {
  for (const pid of checkoutEditors(root)) kill(pid)
  for (const name of ['editor', 'editor-display']) {
    const record = join(root, `.tmp/godot-cli/processes/${name}.json`)
    if (!existsSync(record)) continue
    const { pid, command } = z
      .looseObject({ pid: z.number(), command: z.array(z.string()) })
      .parse(JSON.parse(readFileSync(record, 'utf8')))
    kill(-pid)
    releaseXvfb({ pid, command })
  }
  stopKeepers()
}

/**
 * The MCP calls the fake server recorded, in order.
 * @param f - The fixture.
 * @returns The MCP calls the fake server recorded, in order.
 */
export function recordedCalls(f: Fakes): { name: string; args: Record<string, unknown> }[] {
  return recordedServers(f).map(({ name, args }) => ({ name, args }))
}

/**
 * The MCP calls the fake server recorded, each with the project its server was started for and the
 * language server port it was pinned to (GODOT_MCP_LSP_PORT), if any.
 * @param f - The fixture.
 * @returns The MCP calls the fake server recorded.
 */
export function recordedServers(
  f: Fakes,
): { name: string; args: Record<string, unknown>; project: string; lsp: string | null }[] {
  if (!existsSync(f.mcpLog)) return []
  return readFileSync(f.mcpLog, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) =>
      z
        .looseObject({
          name: z.string(),
          args: z.record(z.string(), z.unknown()),
          project: z.string(),
          lsp: z.string().nullable(),
        })
        .parse(JSON.parse(line)),
    )
}
