// How a run ended: its exit code, and the signal that ended it when one did.
import { tmpdir } from 'node:os'

import { expect, it } from 'vitest'

import { run } from '../src/index.ts'

it('a run a signal ended names the signal, and one that exited names none', async () => {
  const killed = await run(['sh', '-c', 'kill -KILL $$'], { cwd: tmpdir() })
  expect(killed).toMatchObject({ exitCode: 1, signal: 'SIGKILL' })
  const exited = await run(['sh', '-c', 'exit 3'], { cwd: tmpdir() })
  expect(exited.exitCode).toBe(3)
  expect(exited.signal).toBeUndefined()
})
