// What a scenario's play asks of the machine when its import cache is stale.
import { expect, it } from 'vitest'

import { engineClaims } from '../../src/core/engine-limits.ts'
import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import { covers, needsOf, withImport, type PlayTurn } from '../../src/scenario/play-needs.ts'
import { recordPlayTime } from '../../src/scenario/play-times.ts'
import { defined, useFixtures } from '../support/fixtures.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()

const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
const plan = (name: string): Plan => ({
  name,
  recipe: { ...recipe, covers: [] },
  args: [],
  timeout: 120,
})
const headless: ScenarioInput = {
  names: ['a'],
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
  render: 'headless',
}

it("a play whose copies claim less than an import takes the import's claim only while the cache is stale", async () => {
  const { f, ctx } = passCheckout(fixture)
  await recordPlayTime(ctx.ws, {
    name: 'a',
    render: 'headless',
    seconds: 1,
    peakGB: 0.1,
    ok: true,
    at: new Date().toISOString(),
  })
  const { turn } = needsOf(ctx, headless, plan('a'))
  const [importer] = engineClaims(ctx.ws)
  const claimOf = (asked: PlayTurn) => asked.engines[0]?.memory.claimBytes ?? 0
  expect(claimOf(turn)).toBeLessThan(defined(importer).memory.claimBytes)
  expect(withImport(ctx, turn)).toBe(turn)
  f.write('tests/clock.gd', 'class_name Clock\nextends Node\n')
  const importing = withImport(ctx, turn)
  expect(claimOf(importing)).toBe(defined(importer).memory.claimBytes)
  expect(covers(turn, importing)).toBe(false)
  expect(covers(importing, turn)).toBe(true)
})
