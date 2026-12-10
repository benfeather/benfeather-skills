import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'

import '../../src/engine/runs.ts'
import '../../src/scenario/scenarios.ts'
import { inNamespace } from '../support/fixtures.ts'

inNamespace('probe: the slot test without a budget', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const { fixture } = await import('../support/fixtures.ts')
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': '{}',
  })
  f.write('.tmp/draft.gd', 'extends Node\n')
  const engine = join(f.ws.root, '.tmp/godot')
  writeFileSync(engine, '#!/bin/sh\necho Hosting\nsleep 1\necho "Scenario: 1 checks, 0 failures"\n')
  chmodSync(engine, 0o755)
  process.env['GODOT'] = engine
  process.env['ENGINE_RUNTIME_SLOTS'] = '2'
  const result = await execute('scenario run', { names: ['.tmp/draft.gd'], early: 1 }, f.ws.root)
  writeFileSync('/tmp/108-probe.json', JSON.stringify({ error: result.error, data: result.data }))
  expect(true).toBe(true)
})
