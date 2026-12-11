import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { copyCommand, scenarioWorker, type ScenarioWork } from '../../src/scenario/copies.ts'
import { seedPinned } from '../../src/scenario/iteration.ts'
import { endStops } from '../../src/scenario/verdict.ts'
import { mixedPeaks, runMemory } from '../../src/workers/run-memory.ts'
import { defined } from '../support/fixtures.ts'
import { removeWork, work } from '../support/scenario-work.ts'

afterEach(() => {
  removeWork()
})

it('an alone run passes no peers count, so its host does not wait for a client', async () => {
  const w = work('echo "Scenario: 1 checks, 0 failures"', { alone: true })
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; ok: boolean }[]
  }
  expect(result.copies).toHaveLength(1)
  expect(result.copies[0]).toMatchObject({ role: 'host', ok: true })
  expect(readFileSync(join(w.directory, 'host.log'), 'utf8')).not.toContain('--peers')
})

it('each copy reports the seed it logged it played', async () => {
  const w = work(
    'echo "Pit Stop: spawning hotel.tscn from seed 3845876234"; echo "Scenario: 1 checks, 0 failures"',
    { alone: true },
  )
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; seed?: number }[]
  }
  expect(result.copies[0]).toMatchObject({ role: 'host', seed: 3845876234 })
  const pinned = (args: readonly string[]) =>
    seedPinned({ recipe: { ...w.recipe, args } }, '--seed')
  expect(pinned(['--dev', '--seed', '4'])).toBe(true)
  expect(pinned(['--seed=4'])).toBe(true)
  expect(seedPinned({ recipe: w.recipe, seed: 4 }, '--seed')).toBe(true)
  expect(pinned(['--dev', '--empty-pens'])).toBe(false)
})

it('a failed copy leaves the others time to report their own tallies', async () => {
  // The host fails at once; the client still finishes and its tally is reported.
  const w = work(
    'echo Hosting\nif [ "$ROLE" = host ]; then exit 3; fi\nsleep 1\necho "Scenario: 2 checks, 0 failures"',
    {},
  )
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; ok: boolean; exitCode?: number; checks?: number | null }[]
  }
  expect(result.copies.find((c) => c.role === 'host')).toMatchObject({ ok: false, exitCode: 3 })
  expect(result.copies.find((c) => c.role === 'client')).toMatchObject({ ok: true, checks: 2 })
  expect(readFileSync(join(w.directory, 'client.log'), 'utf8')).toContain('--peers 1')
})

it('a late marker the host never logs says the host may be waiting for its Crew', async () => {
  // The host waits for a peer, as --auto-start with the runner's --peers 1 does, and never marks.
  const w = work('echo Hosting\nsleep 30', { late: 'Scenario: ready', lateWait: 1 }, [
    '--auto-start',
  ])
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    error?: string
  }
  expect(result.error).toContain('never logged the late marker')
  expect(result.error).toContain('add --peers 0')
})

it("a check's budget counts from the host's ready line, not from its launch", async () => {
  // The host is 3 s starting under load, past the run's 2 s; then both copies play well inside it.
  const w = {
    ...work(
      'if [ "$ROLE" = host ]; then sleep 3; fi\necho Hosting\nsleep 0.5\necho "Scenario: 1 checks, 0 failures"',
      {},
    ),
    timeout: 2,
  }
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; ok: boolean; timedOut?: boolean }[]
    error?: string
  }
  expect(result.error).toBeUndefined()
  expect(result.copies.map((c) => [c.role, c.ok])).toEqual([
    ['host', true],
    ['client', true],
  ])
})

it("a check's copies are still stopped at its budget once the host is ready", async () => {
  const w = { ...work('echo Hosting\nsleep 30', {}), timeout: 1 }
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; timedOut?: boolean }[]
  }
  expect(result.copies.map((c) => [c.role, c.timedOut])).toEqual([
    ['host', true],
    ['client', true],
  ])
})

it('a host that never logs its ready line fails as not started, not at the budget', async () => {
  const w = { ...work('sleep 30', {}), startup: 1 }
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; timedOut?: boolean }[]
    error?: string
  }
  expect(result.error).toContain("host didn't start within 1 s")
  expect(result.copies).toEqual([expect.objectContaining({ role: 'host', ok: false })])
  // Not timed out, so the run's failure isn't read as stopped at its budget (limitFailure).
  expect(result.copies[0]?.timedOut).not.toBe(true)
})

it('copies stopped because another failed say so, not that they were aborted', async () => {
  // The host fails to compile once it is up; the client would run on for a minute.
  const w = work(
    'echo Hosting\nif [ "$ROLE" = host ]; then sleep 0.5; echo "SCRIPT ERROR: Parse Error: x"; exit 1; fi\nsleep 60',
    {},
  )
  const result = (await scenarioWorker(w, ownEnv(), new AbortController().signal)) as {
    copies: { role: string; ok: boolean; stopped?: string; error?: string }[]
    error?: string
  }
  expect(result.copies.find((c) => c.role === 'host')).toMatchObject({ ok: false })
  expect(result.copies.find((c) => c.role === 'host')?.stopped).toBeUndefined()
  const client = result.copies.find((c) => c.role === 'client')
  expect(client).toMatchObject({ ok: false, stopped: 'stopped after host failed' })
  expect(JSON.stringify(result)).not.toContain('AbortError')
})

it('the worker plays a work record and writes its result beside it', async () => {
  const { atomicJson } = await import('@benfeather-skills/engine-runtime')
  const { playWork } = await import('../../src/workers/scenario.ts')
  const w = work('echo "Scenario: 1 checks, 0 failures"', { alone: true })
  const file = join(w.directory, 'input.json')
  atomicJson(file, w)
  expect(await playWork(file, new AbortController().signal)).toBe(true)
  expect(JSON.parse(readFileSync(join(w.directory, 'result.json'), 'utf8'))).toMatchObject({
    ok: true,
    copies: [{ role: 'host', ok: true, checks: 1 }],
  })
})

it('the worker fails a run whose copies all passed having checked nothing, or that broke', async () => {
  const { atomicJson } = await import('@benfeather-skills/engine-runtime')
  const { playWork } = await import('../../src/workers/scenario.ts')
  const quiet = work('echo "Scenario: 0 checks, 0 failures"', { alone: true })
  const file = join(quiet.directory, 'input.json')
  atomicJson(file, quiet)
  expect(await playWork(file, new AbortController().signal)).toBe(false)
  const result = () =>
    JSON.parse(readFileSync(join(quiet.directory, 'result.json'), 'utf8')) as object
  expect(result()).toMatchObject({ ok: false, error: 'no check ran in any copy.' })
  atomicJson(file, { ...quiet, recipe: null })
  expect(await playWork(file, new AbortController().signal)).toBe(false)
  expect(result()).toMatchObject({ ok: false, error: expect.stringContaining('Error') as unknown })
})

it('a copy draws headless only when its run does, and waits for a peer only with one coming', () => {
  const alone = work('', { alone: true }, ['--seed', '1'])
  expect(copyCommand(alone, 'godot')).toEqual([
    'godot',
    '--log-file',
    join(alone.directory, 'host.godot.log'),
    '--headless',
    '--path',
    alone.project,
    '-s',
    'res://drive.gd',
    '--',
    '--driver',
    'res://a.gd',
    '--local',
    '--port',
    '25000',
    '--seed',
    '1',
  ])
  const drawn = { ...work('', {}), render: 'software' as const }
  expect(copyCommand(drawn, 'godot')).not.toContain('--headless')
  expect(copyCommand(drawn, 'godot').slice(-2)).toEqual(['--peers', '1'])
})

it("a run's step steps its copies", () => {
  const plain = work('', { alone: true })
  expect(copyCommand(plain, 'godot')).not.toContain('--fixed-fps')
  const stepped = { ...plain, stepFps: 60 }
  const command = copyCommand(stepped, 'godot')
  expect(command.slice(command.indexOf('--fixed-fps'), command.indexOf('--fixed-fps') + 2)).toEqual(
    ['--fixed-fps', '60'],
  )
  expect(command.indexOf('--fixed-fps')).toBeLessThan(command.indexOf('-s'))
})

it("an unregistered driver's copies but the host shoot into their role's folder under --out", () => {
  const registered = { ...work('', {}), shots: '/shots' }
  expect(copyCommand(registered, 'godot', 'client').slice(-2)).toEqual(['--out', '/shots'])
  const shots = { ...registered, ownShots: true as const }
  expect(copyCommand(shots, 'godot').slice(-2)).toEqual(['--out', '/shots'])
  expect(copyCommand(shots, 'godot', 'client').slice(-2)).toEqual(['--out', '/shots/client'])
})

it('with headlessClients only the host draws', () => {
  const drawn = { ...work('', {}), render: 'gpu' as const, headlessClients: true as const }
  expect(copyCommand(drawn, 'godot')).not.toContain('--headless')
  expect(copyCommand(drawn, 'godot', 'client')).toContain('--headless')
})

it("a copy writes Godot's log file beside its captured output, never to the shared user://logs", () => {
  const client = work('', {})
  const command = copyCommand(client, 'godot', 'client')
  expect(command.slice(1, 3)).toEqual(['--log-file', join(client.directory, 'client.godot.log')])
})

it('each drawing copy plays on a virtual display of its own; a headless client starts none', async () => {
  // A stand-in Xvfb gives its own process id as its display, and notes that it started.
  const bin = join(mkdtempSync(join(tmpdir(), 'displays-')), 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'Xvfb'), `#!/bin/sh\necho x >> ${bin}/started\necho $$\nexec sleep 30\n`)
  chmodSync(join(bin, 'Xvfb'), 0o755)
  writeFileSync(join(bin, 'lvp.json'), '{}')
  const env = {
    ...ownEnv(),
    PATH: `${bin}:${ownEnv()['PATH']}`,
    GODOT_CLI_VULKAN_SOFTWARE: join(bin, 'lvp.json'),
  }
  const script = 'echo "display: $DISPLAY"; echo Hosting; echo "Scenario: 1 checks, 0 failures"'
  const display = (w: ScenarioWork, role: string) =>
    /display: (\S*)/u.exec(readFileSync(join(w.directory, `${role}.log`), 'utf8'))?.[1]
  try {
    const drawn = { ...work(script, { early: 1 }), render: 'software' as const }
    await scenarioWorker(drawn, env, new AbortController().signal)
    const displays = ['host', 'early1', 'client'].map((role) => display(drawn, role))
    expect(new Set(displays).size).toBe(3)
    expect(readFileSync(join(bin, 'started'), 'utf8')).toBe('x\nx\nx\n')
    rmSync(join(bin, 'started'))
    const host = { ...drawn, headlessClients: true as const }
    await scenarioWorker(host, env, new AbortController().signal)
    expect(readFileSync(join(bin, 'started'), 'utf8')).toBe('x\n')
  } finally {
    rmSync(dirname(bin), { recursive: true, force: true })
  }
})

it('a failed headless client leaves a drawing host playing; any other failure stops the others', () => {
  const drawn = { render: 'gpu' as const, headlessClients: true as const }
  const failed = { command: [], exitCode: 1, output: '', timedOut: false, log: null }
  expect(endStops(drawn, 'client', failed)).toBe('kept')
  expect(endStops(drawn, 'host', failed)).toBe('grace')
  expect(endStops({ render: 'gpu' }, 'client', failed)).toBe('grace')
  expect(endStops({ ...drawn, render: 'headless' }, 'client', failed)).toBe('grace')
  expect(endStops(drawn, 'client', { ...failed, output: 'SCRIPT ERROR: Parse Error: x' })).toBe(
    'now',
  )
  expect(endStops(drawn, 'client', { ...failed, exitCode: 0 })).toBe('none')
})

it('a mixed play measures its drawn host and its headless clients apart, past any other process (#235)', () => {
  const drawn = { ...work('', {}), render: 'gpu' as const, headlessClients: true as const }
  const peaks = [
    { command: copyCommand(drawn, 'godot'), peakBytes: 5 },
    { command: copyCommand(drawn, 'godot', 'client'), peakBytes: 2 },
    { command: ['sh', '-c', 'true'], peakBytes: 9 },
  ]
  expect(mixedPeaks(drawn, peaks)).toEqual({ drawn: 5, headless: 2 })
  // A run whose copies all draw one way has one peak, the most any process held.
  expect(mixedPeaks({ render: drawn.render }, peaks)).toBeUndefined()
  // The run's memory names the headless clients' peak beside the host's.
  const gb = 2 ** 30
  const big = peaks.map(({ command, peakBytes }) => ({ command, peakBytes: peakBytes * gb }))
  const usage = {
    peakMemoryBytes: 16 * gb,
    peakProcessBytes: 9 * gb,
    processPeaks: big,
    gpuSeen: false,
  }
  const ended = { command: [], exitCode: 0, output: '', log: null, timedOut: false, usage }
  const memory = runMemory(drawn, ended, gb)
  expect(memory?.headlessPeakGB).toBeLessThan(defined(memory).peakGB)
})
