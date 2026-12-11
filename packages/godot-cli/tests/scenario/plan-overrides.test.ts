// A scenario run's plan: the recipe with the run's overrides, refused where its peers can't come.
import { expect, it } from 'vitest'

import { execute, z } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

/**
 * A project whose `crew` check's host waits for `peers` peers, its profile naming `peersFlag`.
 *
 * @param peers - The --peers its recipe passes.
 * @param peersFlag - The profile's flag for it, if any.
 * @returns The fixture.
 */
function project(peers: number, peersFlag?: string) {
  const recipe = { alone: false, early: 0, late: null, lateWait: 1 }
  return setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      crew: { ...recipe, script: 'tests/scenarios/a.gd', args: ['--peers', String(peers)] },
    }),
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: {
        manifest: 'tests/scenarios/recipes.json',
        runner: 'tests/scenarios/drive.gd',
        ...(peersFlag === undefined ? {} : { peersFlag }),
      },
    }),
  })
}

const planned = z.array(
  z.object({ recipe: z.object({ late: z.string().nullable(), lateWait: z.number() }) }),
)

it("a run's --late and --late-wait replace the recipe's, an empty --late clearing it", async () => {
  const f = project(1, '--peers')
  const plan = async (late: string) =>
    planned.parse(
      (await execute('scenario run', { names: ['crew'], plan: true, late, lateWait: 7 }, f.ws.root))
        .data,
    )[0]?.recipe
  expect(await plan('Scenario: ready')).toEqual({ late: 'Scenario: ready', lateWait: 7 })
  expect(await plan('')).toMatchObject({ late: null, lateWait: 7 })
})

it('a host told to wait for more peers than start is refused, only where the profile names the flag', async () => {
  const refused = await execute(
    'scenario run',
    { names: ['crew'], plan: true },
    project(3, '--peers').ws.root,
  )
  expect(refused.error?.code).toBe('SCENARIO_PEERS_MISMATCH')
  const unnamed = await execute('scenario run', { names: ['crew'], plan: true }, project(3).ws.root)
  expect(unnamed.error).toBeNull()
})
