// Which plays may join a run's others, and what a join holds of the machine and the checkout.
import { ownEnv, poolStatus, repositoryPool, ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { engineClaims } from '../../src/core/engine-limits.ts'
import type { Context } from '../../src/core/operations.ts'
import { joining } from '../../src/scenario/join.ts'
import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import type { Needs } from '../../src/scenario/play-needs.ts'
import { holdSlots } from '../support/admissions.ts'
import { useFixtures } from '../support/fixtures.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

const input: ScenarioInput = {
  names: [],
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
}
const plan = (timed = false): Plan => ({
  name: 'a',
  recipe: {
    script: 'a.gd',
    args: [],
    alone: true,
    early: 0,
    late: null,
    lateWait: 1,
    covers: [],
    timed,
  },
  args: [],
  timeout: 30,
})
const needs =
  (ctx: Context, own: Plan, render: 'headless' | 'gpu' = 'headless') =>
  (): Needs => ({
    plan: own,
    peaksGB: {},
    turn: { operation: 'scenario run', render, engines: engineClaims(ctx.ws) },
  })

/**
 * Whether a play of `joiner` starts beside `first`, whose turn has begun.
 * @param ctx - The run's context.
 * @param run - The run's options, and its two plays.
 * @returns Whether it does.
 */
async function joins(
  ctx: Context,
  run: Readonly<{ input?: ScenarioInput; first?: Plan; joiner?: Plan }> = {},
): Promise<boolean> {
  const joined = joining(ctx, run.input ?? input)
  joined.began(run.first ?? plan())
  const started = await joined.join(needs(ctx, run.joiner ?? plan()), () => Promise.resolve(true))
  return (await started?.played) ?? false
}

it('a play that times frames, or is on a port the run names, has no sibling beside it', async () => {
  const { ctx } = passCheckout(fixture)
  expect(await joins(ctx)).toBe(true)
  expect(await joins(ctx, { first: plan(true) })).toBe(false)
  expect(await joins(ctx, { joiner: plan(true) })).toBe(false)
  expect(await joins(ctx, { input: { ...input, port: 24680 } })).toBe(false)
})

it('nothing joins in a run inside a slot another run holds, which covers one play', async () => {
  const { ctx } = passCheckout(fixture)
  const holder = await holdSlots(ctx.ws, 1, 'render run', ownEnv())
  try {
    expect(await joins({ ...ctx, env: { ...ctx.env, ...holder.held.env } })).toBe(false)
  } finally {
    await holder.release()
  }
})

it('a join holds its slot only while it plays, and keeps the checkout lease held, drawn or not', async () => {
  vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '64')
  const { ctx } = passCheckout(fixture)
  const letGo: string[] = []
  const checkout: NonNullable<Context['checkout']> = {
    handedOver: false,
    lost: new AbortController().signal,
    release: () => {
      letGo.push('released')
    },
    setDown: () => {
      letGo.push('set down')
    },
    takeBack: () => Promise.reject(new Error('waited for the lease')),
  }
  const leased = { ...ctx, checkout }
  const run = joining(leased, input)
  run.began(plan())
  const held = () => poolStatus(repositoryPool(ctx.ws)).holders.length
  const during = await run.join(needs(leased, plan(), 'gpu'), () => Promise.resolve(held()))
  expect(await during?.played).toBe(1)
  expect(held()).toBe(0)
  expect(letGo).toEqual([])
})

it('a join refused for any reason but too little free fails the run', async () => {
  const { ctx } = passCheckout(fixture)
  const run = joining(ctx, input)
  run.began(plan())
  const broken = () => {
    throw new ToolError('INVALID_ARGUMENT', 'no such engine')
  }
  await expect(run.join(needs(ctx, plan()), broken)).rejects.toThrow('no such engine')
})
