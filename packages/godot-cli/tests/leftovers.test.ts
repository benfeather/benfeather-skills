// The check that fails a run which leaves processes behind (support/leftovers.ts).
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { defined, scratch, until } from './support/fixtures.ts'
import { processesOf, runFolderVariable } from './support/leftovers.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it("finds a run's process by the environment it inherits, and no other run's", async () => {
  const run = (name: string) => {
    const folder = mkdtempSync(join(scratch, name))
    // Not a shell: macOS hides the environment of its own /bin/sh.
    const child = spawn(process.execPath, ['-e', 'await Bun.stdin.text()'], {
      env: { ...ownEnv(), [runFolderVariable]: folder },
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    cleanup.push(() => {
      child.kill('SIGKILL')
    })
    return { folder, pid: defined(child.pid) }
  }
  const [mine, other] = [run('mine-'), run('other-')]
  const pids = (folder: string) => processesOf(folder).map(({ pid }) => pid)
  await until(() => pids(mine.folder).length > 0 && pids(other.folder).length > 0)
  expect(pids(mine.folder)).toEqual([mine.pid])
  expect(pids(other.folder)).toEqual([other.pid])
})
