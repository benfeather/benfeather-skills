// Where a run keeps its state: its checkout's .tmp/blender-cli, or the loose workspace outside git.
import { join } from 'node:path'

import { repo } from '@benfeather-skills/engine-runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { scratch } from './fake.ts'

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock(import('node:os'), async (original) => ({
  ...(await original()),
  homedir: () => home.dir,
}))

afterEach(() => {
  vi.unstubAllEnvs()
})

it("keeps a checkout's state in its .tmp/blender-cli, from any folder inside it", () => {
  const r = repo({ 'scenes/a.txt': '' })
  const ws = checkout(join(r.ws.root, 'scenes'))
  expect(ws).toMatchObject({ root: r.ws.root, state: join(r.ws.root, '.tmp', 'blender-cli') })
})

it("reads the process's own folder when given none", () => {
  expect(checkout()).toEqual(checkout(process.cwd()))
})

it("keeps a loose run's state in ~/.cache without XDG_CACHE_HOME", () => {
  home.dir = scratch()
  vi.stubEnv('XDG_CACHE_HOME', undefined)
  expect(checkout(scratch()).root).toBe(join(home.dir, '.cache', 'blender-cli', 'loose'))
})
