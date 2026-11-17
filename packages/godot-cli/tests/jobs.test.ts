import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { atomicJson, readJson } from '../src/core/context.ts'
import { inspectJob, listJobs, type JobRecord } from '../src/core/job-store.ts'
import { Job } from '../src/core/jobs.ts'
import { alive } from '../src/core/locks.ts'
import { fixture, isolation, defined } from './fixtures.ts'

const tools = resolve(import.meta.dirname, '../src')
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup(initial: Readonly<Record<string, string>> = {}) {
  const f = fixture(initial)
  cleanup.push(f.close)
  return f
}
function owned(child: ChildProcess): ChildProcess {
  cleanup.push(() => {
    try {
      process.kill(-defined(child.pid), 'SIGKILL')
    } catch {
      /* Already gone. */
    }
  })
  return child
}
async function until<T>(probe: () => T | undefined | false, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = probe()
    if (value !== undefined && value !== false) return value
    if (Date.now() > deadline) throw new Error(`Timed out after ${ms} ms`)
    await Bun.sleep(50)
  }
}
const pids = (path: string) =>
  existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map(Number) : []
/** The PIDs a fixture has written so far, or false before it has written any. */
function startedPids(path: string): number[] | false {
  const found = pids(path)
  return found.length > 0 && found
}
/** The ID of the job a worker has marked, once it has. */
async function markedJobId(marker: string): Promise<string> {
  const job = await until(() => existsSync(marker) && readJson<{ jobId: string }>(marker))
  return job.jobId
}
// A zombie awaiting its parent's reap has exited and runs nothing.
const gone = (pid: number) => !alive(pid)

// Engine runs need a private network namespace; restricted runners skip what needs one.
function scenarioFixture() {
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      a: {
        script: 'tests/scenarios/a.gd',
        args: [],
        alone: true,
        early: 0,
        late: null,
        lateWait: 5,
      },
    }),
  })
  // The stand-in engine records its pid, then stays up as a Godot copy would.
  const engine = join(f.ws.root, '.tmp/godot')
  const started = join(f.ws.root, '.tmp/engine.pids')
  mkdirSync(join(f.ws.root, '.tmp'), { recursive: true })
  writeFileSync(engine, `#!/bin/sh\necho $$ >> '${started}'\necho Hosting\nexec sleep 60\n`)
  chmodSync(engine, 0o755)
  return { f, engine, started }
}

function startWorker(
  root: string,
  operation: string,
  input: unknown,
  env: Readonly<Record<string, string>> = {},
): { child: ChildProcess; marker: string } {
  const request = join(root, '.tmp/godot-dev/requests', `${crypto.randomUUID()}.json`)
  atomicJson(request, { operation, input })
  const marker = `${request}.started.json`
  const child = owned(
    spawn(process.execPath, [join(tools, 'workers/job.ts'), request, marker], {
      cwd: root,
      env: { ...process.env, ...env },
      detached: true,
      stdio: 'ignore',
    }),
  )
  return { child, marker }
}

it.skipIf(!isolation)(
  'a SIGKILLed job worker leaves its Godot copies, which the next job reaps',
  async () => {
    const { f, engine, started } = scenarioFixture()
    const { marker } = startWorker(
      f.ws.root,
      'scenario run',
      { names: ['a'], timeout: 60 },
      { GODOT: engine },
    )
    const [copy] = await until(() => startedPids(started))
    const id = await markedJobId(marker)
    const worker = inspectJob(f.ws, id).pid
    process.kill(worker, 'SIGKILL')
    await until(() => gone(worker))
    // Nothing stops the copy when its supervisor dies: it runs on in its own process group.
    await Bun.sleep(300)
    expect(alive(defined(copy))).toBe(true)
    // Starting another job finds the first interrupted and reaps the groups it recorded.
    const next = new Job(f.ws, 'fixture', {})
    next.finish('passed', null)
    await until(() => gone(defined(copy)), 5000)
    expect(inspectJob(f.ws, id).state).toBe('interrupted')
  },
  30_000,
)

// One newline-delimited JSON-RPC exchange with a stdio MCP server.
function mcpClient(child: ChildProcess) {
  let buffer = ''
  const waiting = new Map<number, (message: unknown) => void>()
  defined(child.stdout).on('data', (chunk: Buffer) => {
    buffer += chunk.toString()
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, at)) as { id?: number }
      buffer = buffer.slice(at + 1)
      if (message.id !== undefined) waiting.get(message.id)?.(message)
    }
  })
  let next = 1
  return {
    request(method: string, params: unknown): Promise<unknown> {
      const id = next++
      defined(child.stdin).write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      return new Promise((resolve) => {
        waiting.set(id, resolve)
      })
    },
    notify(method: string): void {
      defined(child.stdin).write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n')
    },
  }
}

it.skipIf(!isolation)(
  'job cancel from the CLI stops an MCP-started job without killing the MCP server',
  async () => {
    const f = setup()
    const started = join(f.ws.root, '.tmp/sleep.pid')
    const server = owned(
      spawn(process.execPath, [join(tools, 'cli.ts'), 'mcp', 'serve'], {
        cwd: f.ws.root,
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      }),
    )
    const client = mcpClient(server)
    await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'jobs-test', version: '1' },
    })
    client.notify('notifications/initialized')
    const call = client.request('tools/call', {
      name: 'godot_dev_network_run',
      arguments: { forward: ['sh', '-c', `echo $$ > '${started}'; exec sleep 60`], timeout: 60 },
    }) as Promise<{ result: { structuredContent: { ok: boolean; error: { code: string } } } }>
    const [sleeper] = await until(() => startedPids(started))
    const [job] = listJobs(f.ws)
    expect(defined(job).pid).toBe(defined(server.pid))
    const cancel = Bun.spawnSync(
      [process.execPath, join(tools, 'cli.ts'), '--json', 'job', 'cancel', defined(job).id],
      { cwd: f.ws.root },
    )
    const result = JSON.parse(cancel.stdout.toString()) as { ok: boolean; data: JobRecord }
    expect(result.ok).toBe(true)
    expect(result.data.state).toBe('cancelled')
    const answer = await call
    expect(answer.result.structuredContent.ok).toBe(false)
    expect(answer.result.structuredContent.error.code).toBe('CANCELLED')
    await until(() => gone(defined(sleeper)), 5000)
    // The server outlives the cancel and still answers.
    expect(alive(defined(server.pid))).toBe(true)
    expect(await client.request('tools/list', {})).toHaveProperty('result.tools')
  },
  30_000,
)

it.skipIf(!isolation)(
  'job cancel stops a detached worker’s job and its children',
  async () => {
    const f = setup()
    const started = join(f.ws.root, '.tmp/sleep.pid')
    const { child, marker } = startWorker(f.ws.root, 'network run', {
      forward: ['sh', '-c', `echo $$ > '${started}'; exec sleep 60`],
      timeout: 60,
    })
    const [sleeper] = await until(() => startedPids(started))
    const id = await markedJobId(marker)
    expect(inspectJob(f.ws, id).dedicated).toBe(true)
    const { cancelJob } = await import('../src/core/jobs.ts')
    expect((await cancelJob(f.ws, id)).state).toBe('cancelled')
    await until(() => gone(defined(sleeper)), 5000)
    await until(() => gone(defined(child.pid)), 5000)
  },
  30_000,
)

it('a spec or script edited while a job runs changes its sources', () => {
  const f = setup({
    '.scratch/map/spec.md': '# Spec\n',
    'game/a.gd': 'extends Node\n',
  })
  const spec = new Job(f.ws, 'scenario run', {})
  f.write('.scratch/map/spec.md', '# Spec\n\nA rule.\n')
  spec.finish('passed', null)
  expect(spec.record.sourceChanged).toBe(true)

  const script = new Job(f.ws, 'scenario run', {})
  f.write('game/a.gd', 'extends Node2D\n')
  script.finish('passed', null)
  expect(script.record.sourceChanged).toBe(true)
})

it('a job whose profile turns invalid mid-run still records its end, its sources changed', () => {
  const f = setup()
  const job = new Job(f.ws, 'scenario run', {})
  f.write('godot-dev.json', '{ "scenarios": { "unknownKey": 1 } }\n')
  job.finish('passed', null)
  expect(job.record.state).toBe('passed')
  expect(job.record.sourceChanged).toBe(true)
})
