import { existsSync, readdirSync } from 'node:fs'

import { expect, it, onTestFinished } from 'vitest'

import { holdsGpu } from '../src/gpu-use.ts'
import { until } from './fixtures.ts'

const renderNode = existsSync('/dev/dri')
  ? readdirSync('/dev/dri').find((name) => name.startsWith('renderD'))
  : undefined

it('a process with no graphics device open holds no GPU', () => {
  expect(holdsGpu([process.pid])).toBe(false)
  expect(holdsGpu([])).toBe(false)
})

it.skipIf(renderNode === undefined)(
  'a process holding a render node open holds the GPU',
  async () => {
    const child = Bun.spawn(['sh', '-c', `exec 3</dev/dri/${renderNode}; sleep 5`])
    onTestFinished(() => {
      child.kill('SIGKILL')
    })
    await until(() => holdsGpu([child.pid]))
    expect(holdsGpu([child.pid])).toBe(true)
  },
)
