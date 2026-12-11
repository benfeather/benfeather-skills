// The tests merge's GUT step picks for a commit, where it picks none.
import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { reachedTests } from '../../src/game-tests/reached-tests.ts'
import { rootContext } from '../support/admissions.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it("picks none for a profile's tests.command, which picks its own", () => {
  const f = setup({ 'project.godot': '' })
  const tests = { command: ['true'] }
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  expect(reachedTests(rootContext(f.ws), base)).toMatchObject({
    tests: [],
    reason: expect.stringContaining('tests.command picks its own tests, so merge runs none'),
  })
})

it('picks none in a project without tests', () => {
  const f = setup({ 'project.godot': '', 'game/net.gd': 'extends Node\n' })
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  expect(reachedTests(rootContext(f.ws), base)).toEqual({
    tests: [],
    reason: 'no *_test.gd under tests/',
  })
})
