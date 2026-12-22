import { expect, it } from 'vitest'

import { alive, awaitEnd } from '../src/index.ts'

it('a wait for a process goes on once it has ended, and says one that outlasts it still runs', async () => {
  const child = Bun.spawn(['sleep', '600'])
  const running = () => alive(child.pid)
  expect(await awaitEnd(running, 30)).toBe(false)
  child.kill('SIGKILL')
  // Longer than the test may run, so only the end of the process ends the wait.
  expect(await awaitEnd(running, Number.POSITIVE_INFINITY)).toBe(true)
})
