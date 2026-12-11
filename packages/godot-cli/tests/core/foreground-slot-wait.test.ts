// A foreground run that records a job waits for its slots only as long as its own wait.

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { operations } from '../../src/core/operations.ts'
import { holdAdmission, holdSlots, slotsEngine } from '../support/admissions.ts'
import { defined, fixture } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

let project: ReturnType<typeof fixture>
beforeEach(() => {
  project = fixture()
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '3'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  delete ownEnv()['ENGINE_RUNTIME_SLOT_WAIT']
  project.close()
})

/**
 * Holds `slots` engine slots in the project as `operation`, inside `env`'s admission if it names
 * one.
 * @param slots - The slots.
 * @param operation - The operation.
 * @param env - The environment it runs under.
 * @returns What it gives.
 */
const take = (
  slots: number,
  operation = 'test',
  env?: Readonly<Record<string, string | undefined>>,
) => holdSlots(project.ws, slots, operation, env)

it.each(['', 'soon'])(
  'a foreground scenario run, which records a job, waits only its wait when ENGINE_RUNTIME_SLOT_WAIT is %j',
  async (setting) => {
    const scenario = defined(operations.get('scenario run'))
    // The real operation's job, lease and wait, with a handler that only takes its slot.
    operations.set('scenario run', {
      ...scenario,
      handler: async (ctx) => {
        const grant = await holdAdmission(ctx.ws, {
          operation: 'scenario run',
          engines: slotsEngine(1),
          inside: engineCaller(ctx),
        })
        await grant.release()
        return null
      },
    })
    ownEnv()['ENGINE_RUNTIME_SLOT_WAIT'] = setting
    const holder = await take(3, 'verify')
    try {
      const outcome = await Promise.race([
        execute('scenario run', { names: ['nope'], wait: 1 }, project.ws.root),
        Bun.sleep(5000).then(() => null),
      ])
      expect(outcome?.jobId).toMatch(/./u)
      expect(outcome?.error).toMatchObject({ code: 'RESOURCE_BUSY', retryable: true })
    } finally {
      await holder.release()
      operations.set('scenario run', scenario)
    }
  },
)
