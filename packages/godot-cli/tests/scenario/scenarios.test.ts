import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { loadOperations } from '../../src/registry.ts'
import { renderChoice, runRender } from '../../src/scenario/plan.ts'
import { scenarioEngines } from '../../src/workers/scenario-engines.ts'
import { defined, inIsolation, until } from '../support/fixtures.ts'
import { removeWork, work } from '../support/scenario-work.ts'

await loadOperations()

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
  removeWork()
})

it('a run draws as it says, else as its recipe pins, else headless or software with --out', () => {
  const recipe = work('', {}).recipe
  const plan = (shots?: string, pinned: Readonly<{ render?: 'gpu' }> = {}) => ({
    recipe: { ...recipe, ...pinned },
    shots,
  })
  expect(runRender({}, plan())).toBe('headless')
  expect(runRender({}, plan('/x'))).toBe('software')
  expect(runRender({}, plan('/x', { render: 'gpu' }))).toBe('gpu')
  expect(runRender({ render: 'software' }, plan(undefined, { render: 'gpu' }))).toBe('software')
  // The option that switched a headless recipe is named, so its runs aren't taken as like for like.
  expect(renderChoice({}, plan('/x'))).toEqual({ render: 'software', why: '--out' })
  expect(renderChoice({ video: 'host' }, plan())).toEqual({ render: 'gpu', why: '--video' })
  expect(renderChoice({}, plan())).toEqual({ render: 'headless' })
})

it('a scenario that exists to take shots draws on the GPU unless the run or --no-shots says otherwise', () => {
  const recipe = { ...work('', {}).recipe, shots: true }
  expect(runRender({}, { recipe })).toBe('gpu')
  expect(runRender({}, { recipe, shots: '/x' })).toBe('gpu')
  expect(runRender({ render: 'software' }, { recipe })).toBe('software')
  expect(renderChoice({ noShots: true }, { recipe })).toEqual({
    render: 'headless',
    why: '--no-shots',
  })
  expect(runRender({ noShots: true, render: 'gpu' }, { recipe })).toBe('gpu')
})

/**
 * A checkout whose one recipe, look, exists to take shots; returns its root.
 * @returns A checkout whose one recipe, look, exists to take shots.
 */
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

it('--no-shots plays a scenario that exists to take shots headless, saving none and warning so', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const run = (input: Readonly<Record<string, unknown>>) =>
    execute('scenario run', { names: ['look'], plan: true, ...input }, root)
  const planned = await run({ noShots: true })
  expect(planned.error).toBeNull()
  const [plan] = z
    .array(
      z.looseObject({
        shots: z.string().optional(),
        args: z.array(z.string()),
        warning: z.string().optional(),
      }),
    )
    .parse(planned.data)
  expect(plan?.shots).toBeUndefined()
  expect(plan?.shots).toBeUndefined()
  expect(plan?.warning).toContain('no shots')
  expect((await run({ noShots: true, render: 'headless' })).error).toBeNull()
  expect((await run({ render: 'headless' })).error?.code).toBe('SCENARIO_NEEDS_RENDER')
  expect((await run({ render: 'headless' })).error?.message).toContain('--no-shots')
  const [warned] = z
    .array(z.looseObject({ warning: z.string().optional() }))
    .parse((await run({})).data)
  expect(warned?.warning).toBeUndefined()
  const both = await run({ noShots: true, out: '.tmp/shots' })
  expect(both.error?.code).toBe('SCENARIO_NO_SHOTS_OUT')
})

it('a run of a scenario that exists to take shots, with nowhere to save them, saves them under .tmp/scenarios/', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const planned = async (input: Readonly<Record<string, unknown>>) => {
    const result = await execute('scenario run', { names: ['look'], plan: true, ...input }, root)
    expect(result.error).toBeNull()
    const [plan] = z.array(z.looseObject({ shots: z.string().optional() })).parse(result.data)
    return defined(plan)
  }
  const defaulted = await planned({})
  expect(defaulted.shots).toMatch(new RegExp(`^${join(root, '.tmp/scenarios/look/')}[^/]+$`, 'u'))
  const given = await planned({ out: '.tmp/mine' })
  expect(given.shots).toBe(join(root, '.tmp/mine'))
  expect((await planned({ video: '.tmp/look.mp4' })).shots).toBeUndefined()
  const headless = await execute(
    'scenario run',
    { names: ['look'], plan: true, render: 'headless' },
    root,
  )
  expect(headless.error?.code).toBe('SCENARIO_NEEDS_RENDER')
})

it('--seed or --out after -- is refused, by its own name or the game option it passes, with the command fixed', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const run = (forward: readonly string[]) =>
    execute('scenario run', { names: ['look'], plan: true, forward }, root)
  const out = await run(['--back', '--out', '.tmp/shots'])
  expect(out.error?.code).toBe('SCENARIO_FLAG_AFTER_DASH')
  expect(out.error?.message).toContain('scenario run look --out .tmp/shots -- --back')
  const seed = await run(['--seed=4'])
  expect(seed.error?.message).toContain('scenario run look --seed 4.')
  expect((await run(['--back'])).error).toBeNull()
})

it('--seed reaches every copy as the game option the profile names, after the words after --', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const root = await shotsCheckout()
  const planned = await execute(
    'scenario run',
    { names: ['look'], plan: true, seed: 4, forward: ['--back'] },
    root,
  )
  expect(planned.error).toBeNull()
  expect(planned.data).toMatchObject([{ seed: 4, args: ['--back'] }])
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

it('a run takes a slot a copy, and two a copy drawn in software', async () => {
  const { fixture } = await import('../support/fixtures.ts')
  const f = fixture()
  cleanup.push(f.ws.root)
  const { recipe } = work('', {})
  const slots = (
    shape: Readonly<{ alone: boolean; early: number }>,
    render: 'headless' | 'gpu' | 'software',
    extra: Readonly<{ headlessClients?: true }> = {},
  ) =>
    scenarioEngines(f.ws, {
      recipe: { ...recipe, ...shape },
      render,
      ...extra,
    }).reduce((sum, { slots: taken = 1 }) => sum + taken, 0)
  expect(slots({ alone: true, early: 0 }, 'headless')).toBe(1)
  expect(slots({ alone: false, early: 1 }, 'gpu')).toBe(3)
  expect(slots({ alone: false, early: 0 }, 'software')).toBe(4)
  expect(slots({ alone: false, early: 0 }, 'software', { headlessClients: true })).toBe(3)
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

inIsolation(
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
    ownEnv()['GODOT'] = engine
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
      const job = z
        .looseObject({ artifacts: z.array(z.string()) })
        .parse(
          JSON.parse(
            readFileSync(join(f.ws.state, 'jobs', defined(result.jobId), 'job.json'), 'utf8'),
          ),
        )
      expect(job.artifacts).toContain(join(f.ws.root, '.tmp/shots/a.png'))
    } finally {
      delete ownEnv()['GODOT']
    }
  },
)

inIsolation(
  "a run takes a slot of the machine's pool a copy, capped at the pool's size with a note",
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { fixture } = await import('../support/fixtures.ts')
    const { poolStatus } = await import('@benfeather-skills/engine-runtime')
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
    ownEnv()['GODOT'] = engine
    ownEnv()['ENGINE_RUNTIME_SLOTS'] = '2'
    // Room for every copy's memory claim on any machine, so the slots alone cap the run.
    ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
    try {
      // A host, an early peer and a client: three copies on a pool of two.
      const running = execute('scenario run', { names: ['.tmp/draft.gd'], early: 1 }, f.ws.root)
      const heldSlots = () =>
        poolStatus(godotPool(f.ws)).holders.reduce((total, h) => total + h.slots, 0)
      await until(() => heldSlots() > 0)
      const held = heldSlots()
      const result = await running
      expect(held).toBe(2)
      expect(result.error).toBeNull()
      const [played] = z
        .looseObject({
          runs: z.array(z.looseObject({ ok: z.boolean(), note: z.string().optional() })),
        })
        .parse(result.data).runs
      expect(played?.ok).toBe(true)
      expect(played?.note).toContain('more than the pool')
      expect(poolStatus(godotPool(f.ws)).held).toBe(0)
    } finally {
      delete ownEnv()['GODOT']
      delete ownEnv()['ENGINE_RUNTIME_SLOTS']
      delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
    }
  },
)
