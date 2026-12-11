import { appendFileSync, chmodSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import {
  costText,
  playCosts,
  playTimesFile,
  recentPeaks,
  recordPlayTime,
  type PlayTime,
} from '../../src/scenario/play-times.ts'
import { defined, inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

const play = (name: string, seconds: number, render = 'gpu'): PlayTime => ({
  name,
  render,
  seconds,
  ok: true,
  at: '2026-11-21T00:00:00.000Z',
})

it('a scenario costs the median of its last 20 plays as it drew, failed ones too, skipping torn lines', async () => {
  const f = setup({})
  // oxlint-disable-next-line eslint/no-await-in-loop -- each record adds to the ones before it
  for (const seconds of [500, 500, 500]) await recordPlayTime(f.ws, play('slow', seconds))
  // oxlint-disable-next-line eslint/no-await-in-loop -- each record adds to the ones before it
  for (let i = 1; i <= 20; i++) await recordPlayTime(f.ws, { ...play('slow', i), ok: i % 2 === 0 })
  appendFileSync(playTimesFile(f.ws), '{"name": "torn"\nnot json\n')
  await recordPlayTime(f.ws, play('quick', 4, 'headless'))
  await recordPlayTime(f.ws, play('quick', 8, 'headless'))
  // One headless play of a drawn scenario has a cost of its own, apart from its drawn median.
  await recordPlayTime(f.ws, play('slow', 2, 'headless'))
  const costs = playCosts(f.ws)
  expect(costs.get('slow')?.get('gpu')).toEqual({ seconds: 11, plays: 20, render: 'gpu' })
  expect(costs.get('slow')?.get('headless')).toEqual({ seconds: 2, plays: 1, render: 'headless' })
  expect(costs.get('quick')?.get('headless')).toEqual({ seconds: 6, plays: 2, render: 'headless' })
  expect(costs.has('torn')).toBe(false)
  expect(costText({ seconds: 63, plays: 16, render: 'gpu' })).toBe('~63 s gpu (median of 16)')
})

it('a scenario shows the most one process held over its recent plays, and the latest limit', async () => {
  const f = setup({})
  await recordPlayTime(f.ws, play('vista', 30))
  await recordPlayTime(f.ws, { ...play('vista', 31), peakGB: 5.94, limitGB: 6 })
  await recordPlayTime(f.ws, { ...play('vista', 29), peakGB: 5.2, limitGB: 8 })
  const cost = playCosts(f.ws).get('vista')?.get('gpu')
  expect(cost).toEqual({ seconds: 30, plays: 3, render: 'gpu', peakGB: 5.94, limitGB: 8 })
  expect(costText(defined(cost))).toBe('~30 s gpu (median of 3), peak 5.94 GB of 8')
  expect(costText({ seconds: 5, plays: 1, render: 'headless', peakGB: 1.1 })).toBe(
    '~5 s headless (median of 1), peak 1.1 GB',
  )
})

it('a mixed play keeps its drawn host’s peak and its headless clients’ apart, each claiming its own way (#235)', async () => {
  const f = setup({})
  await recordPlayTime(f.ws, { ...play('lan', 30), peakGB: 5, headlessPeakGB: 1.5 })
  await recordPlayTime(f.ws, { ...play('lan', 30, 'headless'), peakGB: 1 })
  const peaks = recentPeaks(f.ws, 'lan')
  expect(peaks['gpu']).toBe(5)
  // The clients' peak outgrows the headless plays' own, but never takes the drawn host's.
  expect(peaks['headless']).toBe(1.5)
})

it("a scenario never played headless takes its clients' peak as its headless one, and a way that measured none has none", async () => {
  const f = setup({})
  await recordPlayTime(f.ws, { ...play('lan', 30), peakGB: 5, headlessPeakGB: 1.5 })
  await recordPlayTime(f.ws, play('lan', 60, 'software'))
  appendFileSync(playTimesFile(f.ws), 'null\n')
  expect(recentPeaks(f.ws, 'lan')).toEqual({ gpu: 5, headless: 1.5 })
})

it('the history lives in the main checkout and keeps its newest lines once it grows past 1 MB', async () => {
  const f = setup({})
  expect(playTimesFile(f.ws)).toBe(`${f.ws.mainRoot}/.tmp/godot-cli/scenario-times.jsonl`)
  const line = `${JSON.stringify(play('filler', 1))}\n`
  await recordPlayTime(f.ws, play('oldest', 1))
  appendFileSync(playTimesFile(f.ws), line.repeat(Math.ceil(1_000_000 / line.length)))
  await recordPlayTime(f.ws, play('newest', 7))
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
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
    }),
  })
  await recordPlayTime(f.ws, play('timedOne', 40, 'headless'))
  // A drawn play of a check that plays headless is no part of what it costs.
  await recordPlayTime(f.ws, play('timedOne', 400, 'gpu'))
  const listed = await execute('scenario list', {}, f.ws.root)
  expect(listed.data).toMatchObject({
    timedOne: { playTime: { seconds: 40, plays: 1, render: 'headless' } },
  })
  expect(listed.data).not.toHaveProperty('fresh.playTime')
  const affected = await execute('scenario affected', { files: ['game/x.gd'] }, f.ws.root)
  expect(affected.error).toBeNull()
  expect(affected.data).toMatchObject({ playSeconds: 40, unplayed: ['fresh'] })
})

inNamespace(
  'a scenario run gives the most one of its processes held and its limit, and the history keeps them',
  async () => {
    const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1, memoryGB: 7 }
    const f = setup({
      'project.godot': '[application]\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
      'tests/scenarios/a.gd': 'extends Node\n',
      'tests/scenarios/recipes.json': JSON.stringify({
        roomy: { ...recipe, script: 'tests/scenarios/a.gd' },
      }),
    })
    // Long enough for the watchdog, which measures every 250 ms, to see it.
    const engine = join(f.ws.root, '.tmp/godot')
    f.write('.tmp/godot', '#!/bin/sh\nsleep 0.8\necho "Scenario: 1 checks, 0 failures"\n')
    chmodSync(engine, 0o755)
    vi.stubEnv('GODOT', engine)
    vi.stubEnv('GODOT_CLI_MEMORY_GB', '')
    try {
      const result = await execute('scenario run', { names: ['roomy'] }, f.ws.root)
      expect(result.error).toBeNull()
      const [run] = z
        .looseObject({
          runs: z.array(
            z.looseObject({
              memory: z.looseObject({ peakGB: z.number(), limitGB: z.number() }).optional(),
            }),
          ),
        })
        .parse(result.data).runs
      expect(run?.memory?.limitGB).toBe(7)
      expect(run?.memory?.peakGB).toBeGreaterThan(0)
      expect(playCosts(f.ws).get('roomy')?.get('headless')).toMatchObject({
        limitGB: 7,
        peakGB: run?.memory?.peakGB,
      })
    } finally {
      vi.unstubAllEnvs()
    }
  },
)
