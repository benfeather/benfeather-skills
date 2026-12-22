// A scenario worker that dies before writing its result fails its run with what it printed.
import { chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'

import { expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { processTable } from '../../src/core/process-table.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, inIsolation, until, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

// Plays until the scenario worker that started it is gone.
const player = `#!/bin/sh
touch "$0.started"
while kill -0 "$PPID" 2>/dev/null; do sleep 0.1; done
`

/**
 * Kills the scenario worker playing for `root` outright, as the kernel's out-of-memory killer would.
 * @param root - The checkout.
 */
function killWorker(root: string): void {
  const worker = processTable()?.find(({ command }) => {
    const words = command.join(' ')
    return words.includes('workers/scenario') && words.includes(root)
  })
  process.kill(defined(worker, 'the worker').pid, 'SIGKILL')
}

inIsolation('a run whose worker is killed fails with no result of its own', async () => {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      doomed: { ...recipe, script: 'tests/scenarios/a.gd' },
    }),
  })
  const godot = join(f.ws.root, '.tmp/godot')
  f.write('.tmp/godot', player)
  chmodSync(godot, 0o755)
  vi.stubEnv('GODOT', godot)
  try {
    const running = execute('scenario run', { names: ['doomed'] }, f.ws.root)
    await until(() => existsSync(`${godot}.started`))
    killWorker(f.ws.root)
    const result = await running
    expect(result.error?.code).toBe('SCENARIOS_FAILED')
    expect(result.error?.message).toMatch(/FAIL doomed/u)
  } finally {
    vi.unstubAllEnvs()
  }
})
