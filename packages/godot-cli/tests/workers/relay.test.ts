// The MCP relay, run in this process against the fake Godot MCP server: a session that lists the
// tools and discovers a group, a discovery the server refuses, a call dropped in the editor's auth
// handshake and sent again, and a call cut short by a signal, named as the one attempted.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { relay } from '../../src/workers/mcp.ts'
import { fakes } from '../support/fakes.ts'
import { until } from '../support/fixtures.ts'

// The auth retry waits between its tries; these tests don't.
vi.mock(import('node:timers/promises'), async (original) => {
  const actual = await original()
  return { ...actual, setTimeout: (_delay, value, options) => actual.setTimeout(0, value, options) }
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

/**
 * Runs one relay session of `calls` (after discovering `groups`), with `env` set; its report.
 * @param calls - The calls.
 * @param extra - The extra.
 * @returns What it gives.
 */
async function session(
  calls: readonly string[],
  extra: Readonly<{ groups?: string[]; list?: boolean; env?: Record<string, string> }> = {},
) {
  const f = fakes()
  cleanup.push(f.close)
  for (const [key, value] of Object.entries(f.env(extra.env)))
    if (value !== undefined) vi.stubEnv(key, value)
  const exitCode = process.exitCode
  cleanup.push(() => {
    process.exitCode = exitCode
  })
  const request = join(f.dir, 'request.json')
  const output = join(f.dir, 'result.json')
  atomicJson(request, {
    command: process.execPath,
    args: [join(f.dir, 'server.mjs')],
    cwd: f.dir,
    groups: extra.groups ?? [],
    calls: calls.map((name) => ({ name, arguments: {} })),
    callTimeoutMs: 30_000,
    ...(extra.list === true ? { list: true } : {}),
  })
  return { f, output, done: relay(['bun', 'mcp.ts', request, output]) }
}

const report = (output: string) =>
  z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(output, 'utf8')))

it('a session lists the tools when asked and discovers its groups before its calls', async () => {
  const { output, done } = await session(['editor_refresh'], { groups: ['scene'], list: true })
  await done
  expect(report(output)).toMatchObject({ ok: true, results: [{ name: 'editor_refresh' }] })
  expect(report(output)['tools']).toBeDefined()
})

it('a discovery the server refuses fails the session', async () => {
  const { output, done } = await session(['editor_refresh'], {
    groups: ['scene'],
    env: { FAKE_THROW: 'discover_tools' },
  })
  await done
  expect(report(output)).toMatchObject({
    ok: false,
    error: expect.stringContaining('Discovery failed') as unknown,
  })
})

it('a call dropped in the auth handshake is sent again', async () => {
  const { f, output, done } = await session(['editor_refresh'], {
    env: { FAKE_AUTH_ONCE: 'editor_refresh' },
  })
  await done
  expect(report(output)).toMatchObject({ ok: true })
  const sent = readFileSync(f.mcpLog, 'utf8').trim().split('\n')
  expect(sent).toHaveLength(2)
})

it('a call for a tool the server registers late goes on as the server says so, its timers standing still', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { output, done } = await session(['editor_refresh'], {
    env: { FAKE_LATE: 'editor_refresh' },
  })
  await done
  expect(report(output)).toMatchObject({ ok: true, results: [{ name: 'editor_refresh' }] })
})

it('a call cut short by SIGTERM is named as attempted', async () => {
  const { f, output, done } = await session(['editor_refresh'], {
    env: { FAKE_HANG: 'editor_refresh' },
  })
  await until(() => existsSync(f.mcpLog))
  process.emit('SIGTERM')
  await done
  expect(report(output)).toMatchObject({ ok: false, attempted: 'editor_refresh' })
})
