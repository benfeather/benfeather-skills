// scenario run --since picks by the change alone: an earlier pass changes what it plays, never what
// it picks, and the result names each pick's reason and each pass it reused (#300).
import '../../src/registry.ts'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { git, Job } from 'dev-runtime'
import { expect, it } from 'vitest'

import { execute, type Context } from '../../src/core/operations.ts'
import { jobRequest } from '../../src/jobs/start.ts'
import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import { scenarioReuse } from '../../src/scenario/reuse.ts'
import { defined, isolation, useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const setup = useFixtures()
const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }

/** A checkout whose two checks each cover a game script, both changed since `base`. */
function changedPair() {
  const f = setup({
    'project.godot': '[application]\n',
    'game/a.gd': 'extends Node\n',
    'game/b.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/b.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      a: { ...recipe, script: 'tests/scenarios/a.gd', covers: ['game/a.gd'] },
      b: { ...recipe, script: 'tests/scenarios/b.gd', covers: ['game/b.gd'] },
    }),
  })
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('game/a.gd', 'extends Node\n\nvar a := 1\n')
  f.write('game/b.gd', 'extends Node\n\nvar b := 1\n')
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Change both'])
  // A stand-in engine whose every copy ends having run no check, so each play fails.
  const engine = join(f.ws.root, '.tmp/godot')
  f.write('.tmp/godot', '#!/bin/sh\necho "Scenario: 0 checks, 0 failures"\n')
  chmodSync(engine, 0o755)
  const env = { ...process.env, GODOT: engine }
  const job = new Job(f.ws, 'verify', {})
  const ctx: Context = { ws: f.ws, env, signal: new AbortController().signal, job }
  return { f, base, env, ctx, id: job.record.id }
}

const runInput = (since: string): ScenarioInput => ({
  names: [],
  since,
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
})

it.skipIf(!isolation)(
  'an earlier pass of one pick leaves --since picking the same checks for the same reasons, and the failure names the pass it reused',
  async () => {
    const { f, base, env, ctx, id } = changedPair()
    const first = await inProcess(f.ws.root, 'scenario run', { since: base }, env)
    expect(first.error?.code).toBe('SCENARIOS_FAILED')
    const plans = await inProcess(f.ws.root, 'scenario run', { since: base, plan: true }, env)
    scenarioReuse(ctx, runInput(base), plans.data as Plan[]).keep([
      { name: 'a', iteration: 1, ok: true, copies: [] },
    ])
    const second = await inProcess(f.ws.root, 'scenario run', { since: base }, env)
    expect(second.error?.code).toBe('SCENARIOS_FAILED')
    const { selected: picked } = defined(first.error).details as { selected: { why: object } }
    expect(Object.keys(picked.why)).toEqual(['a', 'b'])
    expect(second.error?.details).toMatchObject({ selected: picked, reused: { a: id } })
    expect(first.error?.details).not.toHaveProperty('reused')
    expect(second.error?.message).toMatch(/\ba\b.*\(job [^)]+\)/u)
  },
)

it('scenario run --since, started as a job, plays the checks scenario affected names', async () => {
  const { f, base } = changedPair()
  const affected = await execute('scenario affected', { since: base }, f.ws.root)
  const job = jobRequest('scenario run', {}, ['--since', base, '--plan'])
  const plans = await execute(job.operation, job.input, f.ws.root)
  const names = (plans.data as { name: string }[]).map((plan) => plan.name).join(' ')
  expect(names).not.toBe('')
  expect(names).toBe((affected.data as { names: string }).names)
  // A change that affects no check plays nothing, and stands as nothing ran, saying why.
  const none = await execute('scenario run', { since: 'HEAD' }, f.ws.root)
  const line = expect.stringMatching(/^nothing ran: no check scenario to play, /u) as unknown
  expect(none).toMatchObject({ ok: true, data: { runs: [], verdict: { line } } })
})
