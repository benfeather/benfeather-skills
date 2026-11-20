import { appendFileSync, readFileSync, statSync } from 'node:fs'

import { expect, it } from 'vitest'

import '../../src/registry.ts'
import { execute } from '../../src/core/operations.ts'
import {
  costText,
  playCosts,
  playTimesFile,
  recordPlayTime,
  type PlayTime,
} from '../../src/scenario/play-times.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

const play = (name: string, seconds: number, render = 'gpu'): PlayTime => ({
  name,
  render,
  seconds,
  ok: true,
  at: '2026-11-21T00:00:00.000Z',
})

it('a scenario costs the median of its last 20 plays as it drew, failed ones too, skipping torn lines', () => {
  const f = setup({})
  for (const seconds of [500, 500, 500]) recordPlayTime(f.ws, play('slow', seconds))
  for (let i = 1; i <= 20; i++) recordPlayTime(f.ws, { ...play('slow', i), ok: i % 2 === 0 })
  appendFileSync(playTimesFile(f.ws), '{"name": "torn"\nnot json\n')
  recordPlayTime(f.ws, play('quick', 4, 'headless'))
  recordPlayTime(f.ws, play('quick', 8, 'headless'))
  // One headless play of a drawn scenario has a cost of its own, apart from its drawn median.
  recordPlayTime(f.ws, play('slow', 2, 'headless'))
  const costs = playCosts(f.ws)
  expect(costs.get('slow')?.get('gpu')).toEqual({ seconds: 11, plays: 20, render: 'gpu' })
  expect(costs.get('slow')?.get('headless')).toEqual({ seconds: 2, plays: 1, render: 'headless' })
  expect(costs.get('quick')?.get('headless')).toEqual({ seconds: 6, plays: 2, render: 'headless' })
  expect(costs.has('torn')).toBe(false)
  expect(costText({ seconds: 63, plays: 16, render: 'gpu' })).toBe('~63 s gpu (median of 16)')
})

it('the history lives in the main checkout and keeps its newest lines once it grows past 1 MB', () => {
  const f = setup({})
  expect(playTimesFile(f.ws)).toBe(`${f.ws.mainRoot}/.tmp/godot-dev/scenario-times.jsonl`)
  const line = `${JSON.stringify(play('filler', 1))}\n`
  recordPlayTime(f.ws, play('oldest', 1))
  appendFileSync(playTimesFile(f.ws), line.repeat(Math.ceil(1_000_000 / line.length)))
  recordPlayTime(f.ws, play('newest', 7))
  expect(statSync(playTimesFile(f.ws)).size).toBeLessThan(1_000_000)
  const lines = readFileSync(playTimesFile(f.ws), 'utf8').trimEnd().split('\n')
  expect(lines).toHaveLength(4000)
  expect(playCosts(f.ws).get('newest')?.get('gpu')?.seconds).toBe(7)
})

it('scenario list and scenario affected say what the scenarios cost to play', async () => {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'game/x.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      timedOne: { ...recipe, script: 'tests/scenarios/a.gd', covers: ['game/'] },
      fresh: { ...recipe, script: 'tests/scenarios/a.gd', covers: ['game/'] },
    }),
    'godot-dev.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
    }),
  })
  recordPlayTime(f.ws, play('timedOne', 40, 'headless'))
  // A drawn play of a check that plays headless is no part of what it costs.
  recordPlayTime(f.ws, play('timedOne', 400, 'gpu'))
  const listed = await execute('scenario list', {}, f.ws.root)
  expect(listed.data).toMatchObject({
    timedOne: { playTime: { seconds: 40, plays: 1, render: 'headless' } },
  })
  expect(listed.data).not.toHaveProperty('fresh.playTime')
  const affected = await execute('scenario affected', { files: ['game/x.gd'] }, f.ws.root)
  expect(affected.error).toBeNull()
  expect(affected.data).toMatchObject({ playSeconds: 40, unplayed: ['fresh'] })
})
