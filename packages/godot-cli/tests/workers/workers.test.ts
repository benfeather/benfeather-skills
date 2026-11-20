import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, readJson } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { playCopies } from '../../src/workers/play.ts'
import { superviseProcess } from '../../src/workers/process.ts'
import { fixture, defined } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

function checkout(): string {
  const f = fixture()
  fixtures.push(f)
  return f.ws.root
}

async function supervisedState(root: string, command: readonly string[]): Promise<string> {
  const request = join(root, 'request.json')
  const record = join(root, 'record.json')
  atomicJson(request, { name: 'task', command, cwd: root, log: join(root, 'task.log'), record })
  await superviseProcess(request, new AbortController().signal)
  return readJson<{ state: string }>(record).state
}

it('the process worker records whether its command passed, failed or never started', async () => {
  const root = checkout()
  expect(await supervisedState(root, [process.execPath, '-e', 'process.exit(0)'])).toBe('passed')
  expect(await supervisedState(root, [process.execPath, '-e', 'process.exit(3)'])).toBe('failed')
  expect(await supervisedState(root, [])).toBe('failed')
})

it('the play worker starts the host, then the other copies on its port with the game options', async () => {
  const root = checkout()
  const engine = join(root, 'engine')
  writeFileSync(engine, '#!/bin/sh\necho "Hosting a local Lobby" "$@"\n')
  chmodSync(engine, 0o755)
  await playCopies(
    { root, copies: 2, port: '25001', args: ['--seed', '1'] },
    new AbortController().signal,
    { ...process.env, GODOT: engine },
  )
  const plays = join(root, '.tmp/godot-dev/play')
  const [run] = readdirSync(plays)
  for (const copy of ['copy_1.log', 'copy_2.log'])
    expect(readFileSync(join(plays, defined(run), copy), 'utf8')).toContain('--port 25001 --seed 1')
})
