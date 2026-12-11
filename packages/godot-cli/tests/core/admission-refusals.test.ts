// Every refusal godot-cli's admission gives an agent, each brought about through the interface it
// meets it at: each names what was refused, who holds it when anyone does, and what to run instead.
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { claim } from '../../src/core/claim.ts'
import { withTurn } from '../../src/core/engine-admission.ts'
import { engineClaims, refuseOversizeClaim } from '../../src/core/engine-limits.ts'
import { lease } from '../../src/core/locks.ts'
import {
  fakeCaller,
  headlessEngine,
  holdAdmission,
  holdSlots,
  rootContext,
  type Held,
} from '../support/admissions.ts'
import { fixture } from '../support/fixtures.ts'
import { namesFix } from '../support/refusals.ts'
import { instance } from '../support/shapes.ts'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  // oxlint-disable-next-line eslint/no-await-in-loop -- cleanups run one at a time, newest first
  for (const close of cleanup.splice(0).toReversed()) await close()
  vi.unstubAllEnvs()
})

/**
 * A fresh checkout and its lease's folder, removed after the test.
 * @returns A fresh checkout and its lease's folder, removed after the test.
 */
function checkout() {
  const f = fixture()
  cleanup.push(f.close)
  return { ws: f.ws, directory: join(f.ws.state, 'locks/workspace') }
}

/**
 * Holds `holding` until the test ends.
 * @param holding - The holding.
 * @returns The held.
 */
async function kept(holding: Promise<Held>): Promise<Held> {
  const held = await holding
  cleanup.push(held.release)
  return held
}

/**
 * What `refuse` fails with; undefined when it succeeds.
 * @param refuse - The refuse.
 * @returns What `refuse` fails with.
 */
async function failureOf(refuse: () => unknown): Promise<unknown> {
  try {
    await refuse()
    return undefined
  } catch (error) {
    return error
  }
}

/**
 * A turn of `operation` drawing on the GPU inside the admission `env` names, timed or not.
 * @param ws - The checkout.
 * @param env - The environment it runs under.
 * @param timed - Whether timed.
 * @returns A turn of `operation` drawing on the GPU inside the admission `env` names, timed or not.
 */
const drawIn = (
  ws: Parameters<typeof rootContext>[0],
  env: Readonly<Record<string, string | undefined>>,
  timed = false,
) =>
  withTurn(
    rootContext(ws, { env, signal: AbortSignal.timeout(2000) }),
    { operation: timed ? 'frame timing' : 'scene shot', render: 'gpu', timed },
    () => Promise.resolve(),
  )

/** Each refusal: its code, whether anyone holds what it refused, and the act that brings it. */
const cases: Readonly<Record<string, { code: string; busy: boolean; refuse: () => unknown }>> = {
  'the checkout lease, its wait run out': {
    code: 'RESOURCE_BUSY',
    busy: true,
    refuse: async () => {
      const { directory } = checkout()
      cleanup.push(await lease(directory, 'verify'))
      return claim(directory, 'test', undefined, 0)
    },
  },
  'the checkout lease, inside an engine run’s memory claim': {
    code: 'RESOURCE_BUSY',
    busy: true,
    refuse: async () => {
      const { ws, directory } = checkout()
      cleanup.push(await lease(directory, 'verify'))
      const memory = await kept(
        holdAdmission(ws, { operation: 'engine run', engines: headlessEngine(ws) }),
      )
      vi.stubEnv('ENGINE_RUNTIME_ADMISSION', memory.held.env['ENGINE_RUNTIME_ADMISSION'])
      return claim(directory, 'import', undefined, 3000)
    },
  },
  'engine slots, inside a wrapper holding fewer than it needs': {
    code: 'RESOURCE_BUSY',
    busy: true,
    refuse: async () => {
      const { ws } = checkout()
      vi.stubEnv('ENGINE_RUNTIME_SLOTS', '2')
      const wrapper = await kept(holdSlots(ws, 1, 'render run'))
      await kept(holdSlots(ws, 1, 'render run'))
      return holdSlots(ws, 2, 'scenario run', wrapper.held.env).then((held) => held.release())
    },
  },
  'the GPU, inside a wrapper that holds only slots': {
    code: 'GPU_NOT_INHERITED',
    busy: true,
    refuse: async () => {
      const { ws } = checkout()
      const wrapper = await kept(
        holdAdmission(ws, { operation: 'render run', engines: headlessEngine(ws) }),
      )
      return drawIn(ws, wrapper.held.env)
    },
  },
  'the whole GPU for a timed run, inside a drawn run sharing it': {
    code: 'GPU_NOT_EXCLUSIVE',
    busy: true,
    refuse: async () => {
      const { ws } = checkout()
      const drawn = await kept(
        holdAdmission(ws, { operation: 'render run', render: 'gpu', timed: false }),
      )
      return drawIn(ws, drawn.held.env, true)
    },
  },
  'memory beyond its parent’s claim, below the floor': {
    code: 'LOW_MEMORY',
    busy: true,
    refuse: async () => {
      const { ws } = checkout()
      const parent = await kept(
        holdAdmission(ws, { operation: 'render run', engines: headlessEngine(ws) }),
      )
      vi.stubEnv('GODOT_CLI_MEMORY_FLOOR_GB', '2')
      const inside = fakeCaller(rootContext(ws, { env: parent.held.env }), { availableGB: [0.5] })
      return holdAdmission(ws, {
        operation: 'scenario run',
        engines: engineClaims(ws, 2, { claim: 'drawn' }),
        inside,
      }).then((held) => held.release())
    },
  },
  'copies claiming more than the whole budget': {
    code: 'MEMORY_OVER_BUDGET',
    busy: false,
    refuse: () => {
      const { ws } = checkout()
      vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '1')
      refuseOversizeClaim(engineClaims(ws, 4, { claim: 'drawn' }), { headlessClients: false })
    },
  },
}

it.for(Object.entries(cases))(
  '%s names what to run instead, and who holds it',
  async ([, { code, busy, refuse }]) => {
    const error = await failureOf(refuse)
    expect(error).toBeInstanceOf(ToolError)
    const refusal = instance(ToolError, error)
    const details = z
      .looseObject({ refused: z.string(), heldBy: z.array(z.unknown()), instead: z.string() })
      .parse(refusal.details)
    expect(refusal.code).toBe(code)
    expect(details.refused).not.toBe('')
    expect(details.instead).toMatch(namesFix)
    expect(refusal.message).toContain(details.instead)
    expect(details.heldBy.length).toBeGreaterThanOrEqual(Number(busy))
  },
)
