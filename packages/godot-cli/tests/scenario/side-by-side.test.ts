// A run of several scenarios plays them at once, as far as the engine slots allow, and its result
// is the one they give in turn.
import { ownEnv, ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'

import { runScenarios } from '../../src/scenario/scenarios.ts'
import { loadOperations } from '../../src/registry.ts'
import { inIsolation, until, useFixtures } from '../support/fixtures.ts'
import { standInEngine } from '../support/pass-fixture.ts'
import { sideBySideRun } from '../support/side-by-side-run.ts'

await loadOperations()

const setup = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

inIsolation(
  'scenarios play at once on the slots there are, each with its own user:// and port, reported in order',
  async () => {
    vi.stubEnv('ENGINE_RUNTIME_SLOTS', '3')
    // The first ends last, so the order they end in is not the one they were named in.
    const plays = sideBySideRun(
      setup,
      { first: {}, second: {}, third: {}, fourth: {} },
      'started 3\n[ "$name" = first ] && started 4',
    )
    const { error, data } = await plays.run()
    expect(error).toBeNull()
    expect(plays.atOnce()).toBe(3)
    expect(data?.runs.map(({ name }) => name)).toEqual(['first', 'second', 'third', 'fourth'])
    const logs = data?.runs.flatMap(({ copies }) => copies.map(({ log }) => log))
    expect(new Set(logs).size).toBe(4)
    const given = plays.given()
    expect(new Set(given.map(({ data: folder }) => folder)).size).toBe(4)
    expect(new Set(given.map(({ port }) => port)).size).toBe(4)
  },
)

inIsolation(
  'with one slot the scenarios play in turn, and none is refused for the slot a sibling holds',
  async () => {
    vi.stubEnv('ENGINE_RUNTIME_SLOTS', '1')
    vi.stubEnv('ENGINE_RUNTIME_SLOT_WAIT', '0')
    const plays = sideBySideRun(setup, { first: {}, second: {} }, 'sleep 0.1')
    expect((await plays.run()).error).toBeNull()
    expect(plays.order()).toEqual(
      ['first', 'second'].flatMap((name) => [`start ${name}`, `end ${name}`]),
    )
  },
)

inIsolation(
  'scenarios of several copies never wait on each other for the slots they lack',
  async () => {
    vi.stubEnv('ENGINE_RUNTIME_SLOTS', '3')
    vi.stubEnv('ENGINE_RUNTIME_SLOT_WAIT', '0')
    const copies = { alone: false }
    const plays = sideBySideRun(setup, { first: copies, second: copies }, 'echo Hosting; sleep 0.1')
    const { error, data } = await plays.run()
    expect(error).toBeNull()
    expect(data?.runs.map(({ copies: played }) => played.length)).toEqual([2, 2])
    expect(plays.atOnce()).toBeLessThanOrEqual(3)
  },
)

inIsolation('a failed scenario fails the run and keeps the others playing', async () => {
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '2')
  const plays = sideBySideRun(
    setup,
    { first: {}, second: {} },
    '[ "$name" = first ] && echo "Scenario: FAIL door" && exit 1',
  )
  const { error } = await plays.run()
  expect(error?.code).toBe('SCENARIOS_FAILED')
  expect(error?.message).toContain('1 of 2')
  expect(plays.given()).toHaveLength(2)
})

inIsolation('a cancel stops every scenario under way, and starts no other', async () => {
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '2')
  const plays = sideBySideRun(setup, { first: {}, second: {}, third: {} }, 'started 4')
  const cancel = new AbortController()
  const running = plays.run({}, cancel.signal)
  await until(() => plays.hasStarted('first') && plays.hasStarted('second'))
  cancel.abort(new ToolError('CANCELLED', 'stopped by the test'))
  expect((await running).error?.code).toBe('CANCELLED')
  expect(plays.hasStarted('third')).toBe(false)
})

inIsolation("verify's scenarios play at once too, under the lease it keeps", async () => {
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '2')
  const plays = sideBySideRun(setup, { first: {}, second: {} }, 'started 2')
  const engine = ownEnv()['GODOT']
  const { ctx } = standInEngine(setup(), 'true')
  const context = { ...ctx, ws: plays.f.ws, env: { ...ctx.env, GODOT: engine } }
  const { verdict } = await runScenarios(context, {
    names: ['first', 'second'],
    godotArgs: [],
    forward: [],
    repeat: 1,
    port: 0,
    plan: false,
    wait: 0,
    fresh: true,
    overwrite: false,
  })
  expect(verdict.outcome).toBe('passed')
  expect(plays.atOnce()).toBe(2)
})
