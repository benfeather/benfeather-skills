// A worktree editor's private display, run in this process so coverage sees it.
import { rmSync, writeFileSync } from 'node:fs'

import { alive } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { managedProcesses, type ManagedProcess } from '../../src/editor/processes.ts'
import { machineDisplays } from '../../src/engine/x-display.ts'
import { editorProject, editorWorktree } from '../support/editor-project.ts'
import { defined, likeLinux, testLimitMs, unhurriedS } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

// A test that runs as on Linux (likeLinux) still finds its editors among this machine's processes
vi.mock('../../src/core/process-table.ts', async (load) => {
  const { machineProcesses } = await import('../support/machine-processes.ts')
  return machineProcesses(load)
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * The display a private display's process was started on.
 * @param process - Its record.
 * @returns The display's number.
 */
const numberOf = (process: ManagedProcess): number => Number(process.command[1]?.slice(1))

likeLinux(
  'a private display whose log no longer names it, or is gone, is replaced, and each number given back',
  async () => {
    const { root, f } = editorProject((close) => {
      cleanup.push(close)
    }, {})
    const wt = editorWorktree(root, 'side', (close) => {
      cleanup.push(close)
    })
    const display = () =>
      defined(managedProcesses(workspace(wt)).find((p) => p.name === 'editor-display'))
    const start = await inProcess(wt, 'editor start', { timeout: unhurriedS }, f.env())
    expect(start.error).toBeNull()
    const spoils = [
      (log: string) => {
        writeFileSync(log, '')
      },
      (log: string) => {
        rmSync(log)
      },
    ]
    for (const spoil of spoils) {
      const old = display()
      spoil(old.log)
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      const restarted = await inProcess(
        wt,
        'editor restart',
        { timeout: unhurriedS, grace: 5 },
        f.env(),
      )
      expect(restarted.error).toBeNull()
      expect(alive(old.pid, old.identity)).toBe(false)
      expect(machineDisplays.holds(numberOf(old), old.pid)).toBe(false)
    }
    const last = display()
    expect(machineDisplays.holds(numberOf(last), last.pid)).toBe(true)
    expect((await inProcess(wt, 'editor stop', { grace: 5 }, f.env())).error).toBeNull()
    expect(machineDisplays.holds(numberOf(last), last.pid)).toBe(false)
  },
  testLimitMs,
)
