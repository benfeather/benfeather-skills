import { rmSync } from 'node:fs'

import { afterEach, expect, it } from 'vitest'

import '../../src/scenario/scenarios.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it('a check scenario refuses --out, before or after --, unless drawn on the GPU, saying why; a sweep or a draft takes it', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const { fixture } = await import('../support/fixtures.ts')
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1, script: 'tests/a.gd' }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      check: recipe,
      sweep: { ...recipe, sweep: true },
    }),
  })
  cleanup.push(f.ws.root)
  f.write('.tmp/draft.gd', 'extends Node\n')
  const run = (names: readonly string[], input: Readonly<Record<string, unknown>>) =>
    execute('scenario run', { names, plan: true, ...input }, f.ws.root)
  for (const out of [{ out: '.tmp/x' }, { forward: ['--out', '.tmp/x'] }]) {
    const refused = await run(['check'], out)
    expect(refused.error?.code).toBe('OUT_ON_CHECK')
    expect(refused.error?.message).toContain('check')
    expect(refused.error?.message).toContain('MEMORY_LIMIT')
    expect(refused.error?.message).toContain('--render gpu')
    // Drawn on the GPU, a check keeps the frames its driver shoots.
    expect((await run(['check'], { ...out, render: 'gpu' })).error).toBeNull()
    const headless = await run(['check'], { ...out, render: 'headless' })
    expect(headless.error?.code).toBe('OUT_ON_CHECK')
    expect(headless.error?.message).not.toMatch(/software|llvmpipe|MEMORY_LIMIT/u)
    expect(headless.error?.message).toContain('--render gpu')
  }
  expect((await run(['check'], {})).error).toBeNull()
  expect((await run(['sweep', '.tmp/draft.gd'], { out: '.tmp/x' })).error).toBeNull()
})

it('--alone over scenarios that play with other copies is refused, naming each of them', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const { fixture } = await import('../support/fixtures.ts')
  const recipe = { args: [], early: 0, late: null, lateWait: 1, script: 'tests/scenarios/a.gd' }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      solo: { ...recipe, alone: true },
      pair: { ...recipe, alone: false },
      crew: { ...recipe, alone: false, early: 2 },
    }),
  })
  cleanup.push(f.ws.root)
  f.write('.tmp/draft.gd', 'extends Node\n')
  const names = ['solo', 'pair', 'crew', '.tmp/draft.gd']
  const alone = await execute('scenario run', { names, plan: true, alone: true }, f.ws.root)
  expect(alone.error?.code).toBe('SCENARIO_NEEDS_COPIES')
  expect(alone.error?.message).toContain('pair, crew')
  expect(alone.error?.message).not.toContain('solo')
  expect(alone.error?.message).toContain('alone: false')
  const fine = await execute(
    'scenario run',
    { names: ['solo', '.tmp/draft.gd'], plan: true, alone: true },
    f.ws.root,
  )
  expect(fine.error).toBeNull()
})
