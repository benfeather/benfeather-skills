// The words a limit's failure and a recipe's list line give, for each shape of run and recipe.
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { renderResult } from '../../src/core/render.ts'
import { loadOperations } from '../../src/registry.ts'
import { limitFailure } from '../../src/scenario/limit-failure.ts'
import { recipeLine } from '../../src/scenario/list.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const fixture = useFixtures()

const host = { role: 'host', ok: false, timedOut: true }

it('a copy stopped at the shot budget names that budget, and an unmeasured run no time', () => {
  expect(
    limitFailure({
      name: 'look',
      iteration: 1,
      ok: false,
      copies: [host],
      timeout: 90,
      budget: 'shots',
    }),
  ).toMatchObject({
    point: 'host stopped at the shot budget',
    bound: '90 s (scenarios.shotBudget)',
  })
  expect(
    limitFailure({ name: 'look', iteration: 1, ok: false, copies: [host], timeout: 90 }),
  ).not.toHaveProperty('measured')
})

it('a stall with no driver time to it names none', () => {
  const stall = { role: 'host', kind: 'frame' as const, ms: 60_000 }
  expect(limitFailure({ name: 'look', iteration: 1, ok: false, stall })).not.toHaveProperty('at')
})

it("a recipe's line names how it is paced and what it costs to play", () => {
  const recipe = {
    script: 'tests/scenarios/a.gd',
    args: ['--dev'],
    alone: true,
    early: 0,
    late: null,
    lateWait: 1,
    covers: [],
    timed: true,
    realTime: true,
    fixedFps: 30,
  }
  const line = recipeLine('look', recipe, { seconds: 12, plays: 3, render: 'headless' })
  expect(line).toMatch(/timed, real time, stepped at 30 fps, plays .*\) {2}--dev$/u)
})

it('scenario list shows a line a recipe', async () => {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      look: { ...recipe, script: 'tests/scenarios/a.gd' },
      walk: { ...recipe, script: 'tests/scenarios/a.gd', timed: true },
    }),
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
    }),
  })
  const text = renderResult(await execute('scenario list', {}, f.ws.root), f.ws.root)
  expect(text.split('\n')).toEqual([
    expect.stringMatching(/^look /u),
    expect.stringMatching(/^walk .*timed/u),
  ])
})
