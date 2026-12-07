import { afterEach, expect, it } from 'vitest'

import { describeWait, gib, repositoryPool } from '../src/index.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

function scratch() {
  const { ws, close } = checkout()
  closing.push(close)
  return ws
}

const since = '2026-01-01T00:00:00.000Z'

it('a wait names each thing it waits for, and who holds each', () => {
  const ws = scratch()
  const floor = { floorGB: 4, setting: 'BLENDER_CLI_MEMORY_FLOOR_GB' }
  const said = describeWait(ws, repositoryPool(ws), {
    slots: 3,
    since,
    gpu: true,
    memory: 2 * gib,
    floor,
  })
  expect(said).toMatch(new RegExp(`^waiting since ${since} for 3 engine slots, which .* hold`, 'u'))
  expect(said).toMatch(/, and for the GPU lease, which .* hold \(/u)
  expect(said).toMatch(/, and for \S+ GB of engine memory, which .* hold \(/u)
  expect(said).toMatch(
    /, and for the 4 GB of available memory .*BLENDER_CLI_MEMORY_FLOOR_GB.*, with [\d.]+ GB available$/u,
  )
})

it('a wait for one slot says so in the singular, and leaves out what it does not wait for', () => {
  const ws = scratch()
  const said = describeWait(ws, repositoryPool(ws), { slots: 1, since, gpu: false, memory: 0 })
  expect(said).toMatch(/for 1 engine slot, which/u)
  expect(said).not.toMatch(/GPU|engine memory|available memory/u)
})
