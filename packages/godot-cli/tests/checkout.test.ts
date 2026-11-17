import '../src/operations/index.ts'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { atomicJson } from '../src/core/context.ts'
import { processIdentity } from '../src/core/locks.ts'
import { execute } from '../src/core/operations.ts'
import { fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

function project(): ReturnType<typeof fixture> {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'godot-dev.json',
    JSON.stringify({ version: 1, devShell: 'none', assets: { blenderProject: 'blender' } }),
  )
  f.write('.godot/cache.txt', 'generated')
  return f
}

const generated = ['.godot', '.fallow', 'node_modules', 'build', '.direnv', 'android']

test('clean lists the generated folders, with .tmp and the Blender venv when asked', async () => {
  const f = project()
  expect((await execute('clean', { evidence: true }, f.ws.root)).data).toEqual({
    applied: false,
    paths: [...generated, 'blender/.venv', '.tmp'],
    evidencePreserved: false,
  })
  expect(existsSync(join(f.ws.root, '.godot'))).toBe(true)
})

test('clean --apply deletes the generated folders and keeps the evidence', async () => {
  const f = project()
  const result = await execute('clean', { apply: true }, f.ws.root)
  expect(result.data).toMatchObject({ applied: true, evidencePreserved: true })
  expect(existsSync(join(f.ws.root, '.godot'))).toBe(false)
  expect(existsSync(f.ws.state)).toBe(true)
})

test('clean refuses while a process it owns is running', async () => {
  const f = project()
  mkdirSync(join(f.ws.state, 'processes'), { recursive: true })
  atomicJson(join(f.ws.state, 'processes/game.json'), {
    name: 'game',
    pid: process.pid,
    identity: processIdentity(process.pid),
    command: ['game'],
    log: 'game.log',
    state: 'running',
  })
  expect((await execute('clean', { apply: true }, f.ws.root)).error?.code).toBe('WORKSPACE_BUSY')
  expect(existsSync(join(f.ws.root, '.godot'))).toBe(true)
})
