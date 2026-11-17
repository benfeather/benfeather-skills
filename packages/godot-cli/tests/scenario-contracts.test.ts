import '../src/operations/index.ts'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import { git } from '../src/core/context.ts'
import { execute } from '../src/core/operations.ts'
import { resolveRecipe } from '../src/operations/scenario-recipes.ts'
import { analyzeCopy } from '../src/operations/scenario-verdict.ts'
import { useFixtures } from './fixtures.ts'

const setup = useFixtures()

test('scenarios are registered data, and helpers cannot be run accidentally', () => {
  const f = setup({
    'tests/scenarios/recipes.json': '{}',
    'tests/scenarios/helper.gd': 'extends RefCounted\n',
  })
  expect(() =>
    resolveRecipe({ ws: f.ws, env: process.env, signal: new AbortController().signal }, 'helper'),
  ).toThrow('not a registered scenario')
})
test('passing assertions followed by a shutdown error fail the scenario', () => {
  const base = { command: ['godot'], exitCode: 0, timedOut: false, log: null }
  expect(
    (
      analyzeCopy({
        ...base,
        output: 'Scenario: 3 checks, 0 failures\nERROR: shutdown failed',
      }) as { ok: boolean }
    ).ok,
  ).toBe(false)
  expect(
    (analyzeCopy({ ...base, output: 'Scenario: 3 checks, 0 failures\n' }) as { ok: boolean }).ok,
  ).toBe(true)
  expect(
    (analyzeCopy({ ...base, output: 'Scenario: 3 checks, 1 failures\n' }) as { ok: boolean }).ok,
  ).toBe(false)
  expect((analyzeCopy({ ...base, output: 'No tally\n' }) as { ok: boolean }).ok).toBe(false)
})
test("X11's NO GRAB on a private display fails no scenario", () => {
  const base = { command: ['godot'], exitCode: 0, timedOut: false, log: null }
  const output =
    'Scenario: 3 checks, 0 failures\nERROR: NO GRAB\n   at: mouse_set_mode (platform/linuxbsd/x11/display_server_x11.cpp:588)\n'
  expect((analyzeCopy({ ...base, output }) as { ok: boolean }).ok).toBe(true)
  expect(
    (analyzeCopy({ ...base, output: `${output}ERROR: NO GRAB here\n` }) as { ok: boolean }).ok,
  ).toBe(false)
})
test('scenario planning needs no dev shell, lease or job artifacts', async () => {
  const f = setup({
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/example.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      example: {
        script: 'tests/scenarios/example.gd',
        args: [],
        alone: true,
        early: 0,
        late: null,
        lateWait: 1,
      },
    }),
  })
  const result = await execute('scenario run', { names: ['example'], plan: true }, f.ws.root)
  expect(result.ok).toBe(true)
  expect(result.jobId).toBeNull()
  expect(existsSync(f.ws.state)).toBe(false)
})

test('scenario affected --since takes the files changed since a commit, committed or not', async () => {
  const f = setup({
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/example.gd': 'extends Node\n',
    'game/a.gd': 'extends Node\n',
    'game/b.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      example: {
        script: 'tests/scenarios/example.gd',
        args: [],
        alone: true,
        early: 0,
        late: null,
        lateWait: 1,
        covers: ['game/a.gd'],
      },
    }),
  })
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('game/a.gd', 'extends Node2D\n')
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Change a'])
  f.write('game/b.gd', 'extends Node2D\n')
  const since = await execute('scenario affected', { since: base }, f.ws.root)
  expect(since.data).toMatchObject({
    scenarios: [{ name: 'example', files: ['game/a.gd'] }],
    noScenario: ['game/b.gd'],
  })
  // --changed sees only what differs from HEAD: the commit's file is gone from it.
  const changed = await execute('scenario affected', { changed: true }, f.ws.root)
  expect(changed.data).toMatchObject({ scenarios: [], noScenario: ['game/b.gd'] })
  const bad = await execute('scenario affected', { since: 'no-such-ref' }, f.ws.root)
  expect(bad.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
  const both = await execute('scenario affected', { since: base, changed: true }, f.ws.root)
  expect(both.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
})

test('scenario affected --since a branch that moved on adds none of its own commits', async () => {
  const f = setup({
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'game/a.gd': 'extends Node\n',
    'game/c.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({}),
  })
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['branch', 'upstream'])
  f.write('game/a.gd', 'extends Node2D\n')
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Change a'])
  git(f.ws.root, ['switch', '-q', 'upstream'])
  f.write('game/c.gd', 'extends Node2D\n')
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Change c'])
  git(f.ws.root, ['switch', '-q', '-'])
  expect(git(f.ws.root, ['merge-base', 'upstream', 'HEAD'])).toBe(base)
  const since = await execute('scenario affected', { since: 'upstream' }, f.ws.root)
  expect(since.data).toMatchObject({ scenarios: [], noScenario: ['game/a.gd'] })
})

test('scenario register writes a manifest the format check accepts', async () => {
  const f = setup({
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/example.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': '{}\n',
  })
  const recipe = {
    script: 'tests/scenarios/example.gd',
    args: ['--seed', '1', '--auto-start'],
    alone: false,
    early: 0,
    late: null,
    lateWait: 120,
    covers: ['game/lobby/'],
  }
  const result = await execute('scenario register', { name: 'example', recipe }, f.ws.root)
  expect(result.ok).toBe(true)
  const manifest = 'tests/scenarios/recipes.json'
  expect(JSON.parse(readFileSync(join(f.ws.root, manifest), 'utf8'))).toEqual({ example: recipe })
  // Short arrays sit on one line, as oxfmt writes them, not one item a line.
  expect(readFileSync(join(f.ws.root, manifest), 'utf8')).toContain(
    '"args": ["--seed", "1", "--auto-start"]',
  )
  const check = await execute('format', { files: [manifest], check: true }, f.ws.root)
  expect(check.ok).toBe(true)
})
