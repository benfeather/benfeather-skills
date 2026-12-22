// The real Godot, drawing on a Mac while a person works: it stays out of their way.
import { setTimeout as sleep } from 'node:timers/promises'

import { macProcesses } from '@benfeather-skills/engine-runtime'
import { expect } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { onMacDesktop, useFixtures, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()

/**
 * What macOS's app registry prints for `args`.
 * @param args - lsappinfo's arguments.
 * @returns Its output, trimmed.
 */
async function apps(...args: readonly string[]): Promise<string> {
  const listing = Bun.spawn(['/usr/bin/lsappinfo', ...args], { stdout: 'pipe', stderr: 'ignore' })
  return (await new Response(listing.stdout).text()).trim()
}

/**
 * The app that has the focus.
 * @returns Its pid.
 */
async function frontmost(): Promise<number> {
  const front = await apps('info', '-only', 'pid', await apps('front'))
  return Number(/pid"?\s*=\s*(\d+)/u.exec(front)?.[1])
}

onMacDesktop(
  'a drawn run never takes the focus',
  async () => {
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      // Long enough to be seen taking the focus, which a window does within its first 0.2 s
      'draws.gd':
        'extends SceneTree\nfunc _initialize() -> void:\n\tawait create_timer(2.0).timeout\n\tprint("drew ", Engine.get_frames_drawn() > 0)\n\tquit()\n',
    })
    const forward = ['--path', '.', '-s', 'res://draws.gd', '--', f.ws.root]
    const run = execute('engine run', { forward, render: 'gpu' }, f.ws.root)
    const state = { ended: false }
    void (async () => {
      await Promise.allSettled([run])
      state.ended = true
    })()
    const godots = new Set<number>()
    const seen = { looks: 0, running: 0, focused: 0 }
    while (!state.ended) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- samples the focus while the run lasts
      const front = await frontmost()
      const ours = (macProcesses() ?? []).filter(({ command }) => command.includes(f.ws.root))
      for (const { pid } of ours) godots.add(pid)
      seen.looks += Number(Number.isInteger(front))
      seen.running += Number(ours.length > 0)
      seen.focused += Number(godots.has(front))
      // oxlint-disable-next-line eslint/no-await-in-loop -- samples the focus while the run lasts
      await sleep(20)
    }
    const result = await run
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ output: expect.stringContaining('drew true') as unknown })
    expect(seen.looks).toBeGreaterThan(10)
    expect(seen.running).toBeGreaterThan(10)
    expect(seen.focused).toBe(0)
  },
  testLimitMs,
)
