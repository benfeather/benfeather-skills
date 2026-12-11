import { readFileSync } from 'node:fs'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { scenarioWorker } from '../../src/scenario/copies.ts'
import { softwareStallLimits } from '../../src/scenario/software-stall-limits.ts'
import { softwareStall } from '../../src/scenario/stall.ts'
import { withXvfb } from '../support/fixtures.ts'
import { removeWork, work } from '../support/scenario-work.ts'

afterEach(() => {
  removeWork()
  delete ownEnv()['GODOT_CLI_VULKAN_SOFTWARE']
})

const stalled = readFileSync(
  new URL('../support/fixtures/software-stall-host.log', import.meta.url),
  'utf8',
)

it("a software copy's hitch over the cap before its first step is a stall; one after it, or under it, is not", () => {
  expect(softwareStall(stalled)).toMatchObject({ kind: 'sum', at: 332.8 })
  expect(softwareStall(stalled)?.ms).toBeGreaterThan(softwareStallLimits.totalMs)
  const stepped = stalled.replace(
    'Scenario: a hitch of 100866',
    'Scenario: arrival, at 300.0 s\nScenario: a hitch of 100866',
  )
  expect(softwareStall(stepped)).toBeNull()
  const checked = stalled.replace(
    'Scenario: a hitch of 100866',
    'Scenario: PASS the hotel built\nScenario: a hitch of 100866',
  )
  expect(softwareStall(checked)).toBeNull()
  expect(softwareStall(stalled.split('\n').slice(0, 8).join('\n'))).toBeUndefined()
})

it('one long frame, such as a shader compile, is no stall; a second over the cap, or frames summing over the budget, are', () => {
  const lines = (...ms: readonly number[]) =>
    ms.map((n, i) => `Scenario: a hitch of ${n} ms, at ${i + 1}.0 s`).join('\n')
  expect(softwareStall(lines(45_000, 2000))).toBeUndefined()
  expect(softwareStall(lines(45_000, 31_000))).toEqual({ kind: 'frame', ms: 31_000, at: 2 })
  // Only hitches of 5 s or more count toward the sum, however short a frame the driver logs.
  expect(
    softwareStall(lines(20_000, 25_000, 25_000, ...Array.from({ length: 60 }, () => 4999))),
  ).toBeUndefined()
  expect(softwareStall(lines(20_000, 25_000, 25_000, 25_000))).toEqual({
    kind: 'sum',
    ms: 95_000,
    at: 4,
  })
})

withXvfb(
  'a software run that stalls before its first step stops, naming the copy and its stall',
  async () => {
    const w = {
      ...work(
        'echo "Scenario: a hitch of 31000 ms, at 35.0 s"; echo "Scenario: a hitch of 31000 ms, at 70.0 s"; sleep 5; echo "Scenario: 1 checks, 0 failures"',
        { alone: true },
      ),
      render: 'software' as const,
    }
    ownEnv()['GODOT_CLI_VULKAN_SOFTWARE'] = w.executable
    const result = z
      .looseObject({
        copies: z.array(z.looseObject({ role: z.string(), ok: z.boolean() })),
        stall: z.unknown().optional(),
      })
      .parse(await scenarioWorker(w, ownEnv(), new AbortController().signal))
    expect(result.copies[0]).toMatchObject({ role: 'host', ok: false })
    expect(result.stall).toEqual({ role: 'host', kind: 'frame', ms: 31_000, at: 70 })
  },
)
