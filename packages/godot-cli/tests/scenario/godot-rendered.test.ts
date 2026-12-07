// An engine-side --headless among a scenario run's --godot-args decides how the run draws: Godot
// plays every copy headless, so the run is admitted, given its GPU turn and recorded headless.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import '../../src/scenario/scenarios.ts'
import { godotRendered } from '../../src/scenario/godot-rendered.ts'
import { isolation } from '../support/fixtures.ts'
import { soloCheckout } from '../support/gpu-runs.ts'
import { heldGrant } from '../support/held-grant.ts'

it("--headless among Godot's own --godot-args makes the run headless; after Godot's -- it is the script's", () => {
  const drawn = { render: 'gpu' as const, godotArgs: ['--verbose', '--headless'] }
  expect(godotRendered(drawn)).toEqual({ render: 'headless', godotArgs: ['--verbose'] })
  const scripts = { godotArgs: ['--verbose', '--', '--headless'] }
  expect(godotRendered(scripts)).toEqual(scripts)
})

it.skipIf(!isolation)(
  'a drawn recipe played with --godot-args --headless plays without the GPU and is recorded headless (#235)',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { playTimesFile } = await import('../../src/scenario/play-times.ts')
    let plays = ''
    const f = soloCheckout(
      (checkout) => {
        plays = join(checkout, '../../plays')
        return `echo "$* held=${heldGrant('gpu')}" >> ${plays}`
      },
      { drawn: { script: 'tests/a.gd', args: [], alone: true, early: 0, render: 'gpu' } },
    )
    try {
      const run = { names: ['drawn'], godotArgs: ['--headless'] }
      expect(await execute('scenario run', run, f.ws.root)).toMatchObject({ error: null })
      expect(readFileSync(plays, 'utf8')).toMatch(/--headless .*held=$/mu)
      const recorded = readFileSync(playTimesFile(f.ws), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { name: string; render: string })
      expect(recorded).toEqual([expect.objectContaining({ name: 'drawn', render: 'headless' })])
    } finally {
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
  60_000,
)
