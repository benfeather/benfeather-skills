import { join } from 'node:path'

import { expect, it } from 'vitest'

import { engineLogArgs } from '../../src/core/environment.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

it("an agent's Godot run writes its log file beside its captured output", () => {
  const { ws } = fixture()
  expect(engineLogArgs(ws, '/repo/.tmp/godot-cli/jobs/j/logs/engine.log')).toEqual([
    '--log-file',
    '/repo/.tmp/godot-cli/jobs/j/logs/engine.godot.log',
  ])
})

it('a run with no captured output writes its log file to the state folder, not user://logs', () => {
  const { ws } = fixture()
  expect(engineLogArgs(ws)).toEqual(['--log-file', join(ws.state, 'engine.godot.log')])
})
