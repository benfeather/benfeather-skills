// What a job that has not started yet says about why.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { lease } from '../../src/core/locks.ts'
import { pendingError } from '../../src/jobs/start.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return f
}

it('a job that has not started names the lease it waits behind, while its worker runs', async () => {
  const f = setup()
  const child = spawn('sleep', ['30'])
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'verify')
  cleanup.push(() => {
    child.kill('SIGKILL')
  }, release)
  const waiting = pendingError(f.ws, 'request.json', child)
  expect(waiting.message).toContain('waiting for the checkout lease, which verify (pid ')
  expect(
    z.looseObject({ waitingBehind: z.string() }).parse(waiting.details).waitingBehind,
  ).toStartWith('verify (pid ')
  // A worker that exited (not one killed by a signal, whose exit code stays null) waits on nothing.
  const done = spawn('true')
  await new Promise((resolve) => {
    done.once('exit', resolve)
  })
  const exited = pendingError(f.ws, 'request.json', done)
  expect(exited.message).toContain('inspect jobs (job list) before retrying')
  expect(existsSync(join(f.ws.state, 'locks/workspace'))).toBe(true)
})
