import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { renderChoice, runRender } from '../../src/scenario/plan.ts'
import { runSlots } from '../../src/workers/scenario.ts'
import '../../src/engine/runs.ts'
import '../../src/scenario/scenarios.ts'
import { isolation, defined, poll } from '../support/fixtures.ts'
import { removeWork, work } from '../support/scenario-work.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
  removeWork()
})

it('a run draws as it says, else as its recipe pins, else headless or software with --out', () => {
  const recipe = work('', {}).recipe
  const plan = (args: readonly string[], pinned: Readonly<{ render?: 'gpu' }> = {}) => ({
    recipe: { ...recipe, ...pinned },
    args,
  })
  expect(runRender({}, plan([]))).toBe('headless')
  expect(runRender({}, plan(['--out', '/x']))).toBe('software')
  expect(runRender({}, plan(['--out', '/x'], { render: 'gpu' }))).toBe('gpu')
  expect(runRender({ render: 'software' }, plan([], { render: 'gpu' }))).toBe('software')
  // The option that switched a headless recipe is named, so its runs aren't taken as like for like.
  expect(renderChoice({}, plan(['--out', '/x']))).toEqual({ render: 'software', why: '--out' })
  expect(renderChoice({ video: 'host' }, plan([]))).toEqual({ render: 'gpu', why: '--video' })
  expect(renderChoice({}, plan([]))).toEqual({ render: 'headless' })
})

it('a scenario that exists to take shots draws on the GPU unless the run says otherwise', () => {
  const recipe = { ...work('', {}).recipe, shots: true }
  expect(runRender({}, { recipe, args: [] })).toBe('gpu')
  expect(runRender({}, { recipe, args: ['--out', '/x'] })).toBe('gpu')
  expect(runRender({ render: 'software' }, { recipe, args: [] })).toBe('software')
})

/** A checkout whose one recipe, look, exists to take shots; returns its root. */
async function shotsCheckout(): Promise<string> {
  const { fixture } = await import('../support/fixtures.ts')
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/shots.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      look: { ...recipe, script: 'tests/scenarios/shots.gd', shots: true },
    }),
  })
  cleanup.push(f.ws.root)
  return f.ws.root
}

it('a headless run of a scenario that exists to take shots is refused up front', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const shots = { names: ['look'], plan: true, out: '.tmp/shots' }
  const headless = await execute('scenario run', { ...shots, render: 'headless' }, root)
  expect(headless.error?.code).toBe('SCENARIO_NEEDS_RENDER')
  expect(headless.error?.message).toContain('look')
  expect(headless.error?.message).toContain('needs --render gpu')
  expect(headless.error?.message).toContain('shots: true')
  const drawn = await execute('scenario run', shots, root)
  expect(drawn.error).toBeNull()
})

it('a run of a scenario that exists to take shots, with nowhere to save them, saves them under .tmp/scenarios/', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const planned = async (input: Readonly<Record<string, unknown>>) => {
    const result = await execute('scenario run', { names: ['look'], plan: true, ...input }, root)
    expect(result.error).toBeNull()
    const [plan] = result.data as { shots?: string; args: string[] }[]
    return defined(plan)
  }
  const defaulted = await planned({})
  expect(defaulted.shots).toMatch(new RegExp(`^${join(root, '.tmp/scenarios/look/')}[^/]+$`, 'u'))
  expect(defaulted.args.slice(-2)).toEqual(['--out', defaulted.shots])
  const given = await planned({ out: '.tmp/mine' })
  expect(given.shots).toBe(join(root, '.tmp/mine'))
  expect(given.args.filter((arg) => arg === '--out')).toHaveLength(1)
  expect((await planned({ video: '.tmp/look.mp4' })).shots).toBeUndefined()
  const headless = await execute(
    'scenario run',
    { names: ['look'], plan: true, render: 'headless' },
    root,
  )
  expect(headless.error?.code).toBe('SCENARIO_NEEDS_RENDER')
})

it('a check scenario refuses --out, before or after --, saying why; a sweep or a draft takes it', async () => {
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
  }
  expect((await run(['check'], {})).error).toBeNull()
  expect((await run(['sweep', '.tmp/draft.gd'], { out: '.tmp/x' })).error).toBeNull()
})

it('--out after -- saves the shots as --out before it does', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const forwarded = await execute(
    'scenario run',
    { names: ['look'], plan: true, forward: ['--back', '--out', '.tmp/shots'] },
    root,
  )
  expect(forwarded.error).toBeNull()
  expect(JSON.stringify(forwarded.data)).toContain(join(root, '.tmp/shots'))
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

it("a recipe can pin its clients headless, and a run's own headlessClients overrides it", async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const { fixture } = await import('../support/fixtures.ts')
  const recipe = { args: [], alone: false, early: 2, late: null, lateWait: 1 }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      siege: { ...recipe, script: 'tests/scenarios/a.gd', headlessClients: true },
    }),
  })
  cleanup.push(f.ws.root)
  const pinned = await execute('scenario run', { names: ['siege'], plan: true }, f.ws.root)
  expect(pinned.data).toMatchObject([{ recipe: { headlessClients: true } }])
  const drawn = await execute(
    'scenario run',
    { names: ['siege'], plan: true, headlessClients: false },
    f.ws.root,
  )
  expect(drawn.data).toMatchObject([{ recipe: { headlessClients: false } }])
})

it('a run takes a slot a copy, and two a copy drawn in software', () => {
  expect(runSlots({ alone: true, early: 0 }, 'headless')).toBe(1)
  expect(runSlots({ alone: false, early: 1 }, 'gpu')).toBe(3)
  expect(runSlots({ alone: false, early: 0 }, 'software')).toBe(4)
  expect(runSlots({ alone: false, early: 0 }, 'software', true)).toBe(3)
})

it('an unregistered driver path plays with default options, or the ones given', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const { fixture } = await import('../support/fixtures.ts')
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': '{}',
    'tests/scenarios/helper.gd': 'extends RefCounted\n',
  })
  cleanup.push(f.ws.root)
  f.write('.tmp/draft.gd', 'extends Node\n')
  const plan = await execute('scenario run', { names: ['.tmp/draft.gd'], plan: true }, f.ws.root)
  expect(plan.data).toMatchObject([
    { name: '.tmp/draft.gd', unregistered: true, args: ['--seed', '1', '--auto-start'] },
  ])
  const given = await execute(
    'scenario run',
    { names: ['.tmp/draft.gd'], plan: true, alone: true, forward: ['--dev'] },
    f.ws.root,
  )
  expect(given.data).toMatchObject([{ recipe: { alone: true }, args: ['--dev'] }])
  const missing = await execute('scenario run', { names: ['.tmp/none.gd'], plan: true }, f.ws.root)
  expect(missing.error?.code).toBe('FILE_NOT_FOUND')
  const helper = await execute('scenario run', { names: ['helper'], plan: true }, f.ws.root)
  expect(helper.error?.code).toBe('SCENARIO_NOT_FOUND')
})

it.skipIf(!isolation)(
  'a draft driver outside the private project is linked into it for the copies',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { fixture } = await import('../support/fixtures.ts')
    const f = fixture({
      'project.godot': '[application]\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
      'tests/scenarios/recipes.json': '{}',
    })
    cleanup.push(f.ws.root)
    f.write('.tmp/draft.gd', 'extends Node\n')
    // The stand-in engine passes only when the driver it is given exists in its project.
    const engine = join(f.ws.root, '.tmp/godot')
    writeFileSync(
      engine,
      '#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in --path) p=$2;; --driver) d=$2;; esac; shift; done\ntest -f "$p/${d#res://}" && echo "Scenario: 1 checks, 0 failures"\n',
    )
    chmodSync(engine, 0o755)
    process.env['GODOT'] = engine
    try {
      // A shot left under --out becomes an artifact of the job; headless, since --out draws.
      f.write('.tmp/shots/a.png', '')
      const result = await execute(
        'scenario run',
        { names: ['.tmp/draft.gd'], alone: true, out: '.tmp/shots', render: 'headless' },
        f.ws.root,
      )
      expect(result.error).toBeNull()
      expect(result.data).toMatchObject({ runs: [{ name: '.tmp/draft.gd', ok: true }] })
      const job = JSON.parse(
        readFileSync(join(f.ws.state, 'jobs', defined(result.jobId), 'job.json'), 'utf8'),
      ) as { artifacts: string[] }
      expect(job.artifacts).toContain(join(f.ws.root, '.tmp/shots/a.png'))
    } finally {
      delete process.env['GODOT']
    }
  },
)

it.skipIf(!isolation)(
  "a run takes a slot of the machine's pool a copy, capped at the pool's size with a note",
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { fixture } = await import('../support/fixtures.ts')
    const { poolStatus } = await import('dev-runtime')
    const { godotPool } = await import('../../src/core/engine-limits.ts')
    const f = fixture({
      'project.godot': '[application]\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
      'tests/scenarios/recipes.json': '{}',
    })
    cleanup.push(f.ws.root)
    f.write('.tmp/draft.gd', 'extends Node\n')
    const engine = join(f.ws.root, '.tmp/godot')
    writeFileSync(
      engine,
      '#!/bin/sh\necho Hosting\nsleep 1\necho "Scenario: 1 checks, 0 failures"\n',
    )
    chmodSync(engine, 0o755)
    process.env['GODOT'] = engine
    process.env['GODOT_DEV_SLOTS'] = '2'
    try {
      // A host, an early peer and a client: three copies on a pool of two.
      const running = execute('scenario run', { names: ['.tmp/draft.gd'], early: 1 }, f.ws.root)
      const heldSlots = () =>
        poolStatus(godotPool(f.ws)).holders.reduce((total, h) => total + h.slots, 0)
      await poll(() => heldSlots() > 0)
      const held = heldSlots()
      const result = await running
      expect(held).toBe(2)
      expect(result.error).toBeNull()
      const [played] = (result.data as { runs: { ok: boolean; note?: string }[] }).runs
      expect(played?.ok).toBe(true)
      expect(played?.note).toContain('more than the pool')
      expect(poolStatus(godotPool(f.ws)).held).toBe(0)
    } finally {
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_SLOTS']
    }
  },
)
