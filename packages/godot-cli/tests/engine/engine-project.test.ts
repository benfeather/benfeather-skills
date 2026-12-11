// A job's private engine project: what it refuses to take from the checkout, and how it names a
// stale cache it imported.
import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { describeStale, engineProject } from '../../src/engine/godot.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it('a checkout holding godot_cli_tools at its top is refused, as the project keeps that name for its helpers', () => {
  const f = setup({ 'project.godot': '[application]\n', 'godot_cli_tools/a.gd': 'extends Node\n' })
  const ctx = {
    ws: f.ws,
    env: {},
    signal: new AbortController().signal,
    job: new Job(f.ws, 'verify', {}),
  }
  expect(() => engineProject(ctx)).toThrow(expect.objectContaining({ code: 'RESERVED_PATH' }))
})

it('a stale cache of assets alone is described by its assets', () => {
  expect(describeStale({ imported: true, assets: ['art/a.png'] })).toBe('assets art/a.png')
})
