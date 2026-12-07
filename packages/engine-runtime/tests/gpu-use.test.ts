import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, onTestFinished } from 'vitest'

import { holdsGpu } from '../src/gpu-use.ts'
import { until } from './fixtures.ts'
import { onPlatform } from './platform.ts'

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

it("on Linux a process's open device files say whether it holds the GPU; one /proc can't show, or any off Linux, holds none", async () => {
  const proc = mkdtempSync(join(tmpdir(), 'gpu-use-'))
  onTestFinished(() => {
    rmSync(proc, { recursive: true, force: true })
  })
  const open = (pid: number, fds: Readonly<Record<string, string>>) => {
    mkdirSync(join(proc, String(pid), 'fd'), { recursive: true })
    for (const [fd, target] of Object.entries(fds))
      symlinkSync(target, join(proc, String(pid), 'fd', fd))
  }
  open(1, { '0': '/dev/null', '1': '/dev/pts/0' })
  open(2, { '0': '/dev/null', '3': '/dev/dri/renderD128' })
  // A descriptor closed as it is read leaves no link to read.
  writeFileSync(join(proc, '1', 'fd', '9'), '')
  expect(await onPlatform('linux', () => holdsGpu([1], proc))).toBe(false)
  expect(await onPlatform('linux', () => holdsGpu([1, 2], proc))).toBe(true)
  expect(await onPlatform('linux', () => holdsGpu([3], proc))).toBe(false)
  expect(await onPlatform('darwin', () => holdsGpu([2], proc))).toBe(false)
})
