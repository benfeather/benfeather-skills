// What a run's result keeps of its output: the tail, marked when its front was cut.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { run } from '../src/index.ts'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/**
 * A command that prints `count` numbered lines.
 * @param count - How many lines.
 * @returns The lines.
 */
function lines(count: number): string[] {
  return ['sh', '-c', `seq 1 ${count}`]
}

it('marks a captured output cut to maxOutput, and leaves one that fits unmarked', async () => {
  const cut = await run(lines(1000), { cwd: tmpdir(), maxOutput: 100 })
  expect(cut.output).toHaveLength(100)
  expect(cut.output.endsWith('1000\n')).toBe(true)
  expect(cut.truncated).toBe(true)
  const whole = await run(lines(10), { cwd: tmpdir(), maxOutput: 100 })
  expect(whole.output).toBe('1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n')
  expect(whole).not.toHaveProperty('truncated')
})

it('marks a logged output cut to maxOutput, and leaves one that fits unmarked', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'run-output-'))
  folders.push(folder)
  const cut = await run(lines(1000), { cwd: folder, log: join(folder, 'cut.log'), maxOutput: 100 })
  expect(cut.output).toHaveLength(100)
  expect(cut.truncated).toBe(true)
  const whole = await run(lines(10), {
    cwd: folder,
    log: join(folder, 'whole.log'),
    maxOutput: 100,
  })
  expect(whole.output).toBe('1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n')
  expect(whole).not.toHaveProperty('truncated')
})
