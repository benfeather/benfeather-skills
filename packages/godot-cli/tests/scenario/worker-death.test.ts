// A scenario worker that dies before writing its result fails its run with what it printed.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

// Climbs from itself to the scenario worker that started it, and kills it outright, as the kernel's
// out-of-memory killer would.
const killer = `#!/bin/sh
p=$$
while [ "$p" -gt 1 ]; do
  p=$(sed 's/.*) //' "/proc/$p/stat" | cut -d' ' -f2)
  if tr '\\0' ' ' < "/proc/$p/cmdline" | grep -q 'workers/scenario'; then kill -9 "$p"; exit 0; fi
done
`

inNamespace('a run whose worker is killed fails with no result of its own', async () => {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      doomed: { ...recipe, script: 'tests/scenarios/a.gd' },
    }),
  })
  f.write('.tmp/godot', killer)
  chmodSync(join(f.ws.root, '.tmp/godot'), 0o755)
  vi.stubEnv('GODOT', join(f.ws.root, '.tmp/godot'))
  try {
    const result = await execute('scenario run', { names: ['doomed'] }, f.ws.root)
    expect(result.error?.code).toBe('SCENARIOS_FAILED')
    expect(result.error?.message).toMatch(/FAIL doomed/u)
  } finally {
    vi.unstubAllEnvs()
  }
})
