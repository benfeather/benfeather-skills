// The worker runs the even arm and a child process the odd one, so the fixture's suite reaches
// 100% only if the child's coverage counts.
import { fileURLToPath } from 'node:url'

import { expect, it } from 'vitest'

import { parity } from '../src/parity.ts'

it('names an even number in the worker', () => {
  expect(parity(2)).toBe('even')
})

it('names an odd number in a child process', () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
  const child = Bun.spawnSync([process.execPath, cli, '3'])
  expect(child.stdout.toString()).toBe('odd')
})

// oxlint-disable-next-line node/no-process-env -- coverage-run.test.ts asks for a failing run through it
it.runIf(process.env['DEMO_FAIL'] === '1')('fails when the run asks it to', () => {
  expect.fail('the run asked for a failing test')
})
