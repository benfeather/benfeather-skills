import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { renderResult } from '../../src/core/render.ts'
import { chooseScenarios } from '../../src/extensions/merge/merge-scenarios.ts'
import { loadOperations } from '../../src/registry.ts'
import { affectedScenarios } from '../../src/scenario/affected-scenarios.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const recipe = { args: [], alone: false, early: 0, late: null, lateWait: 1 }
const none = { unitTest: () => false, edited: () => [] }

it('a path maps to each scenario whose script or covered folder holds it, before what loads it, saying which', () => {
  const recipes = {
    hive: { ...recipe, script: 'tests/scenarios/hive.gd', covers: ['game/hive/'] },
    nest: { ...recipe, script: 'tests/scenarios/nest.gd', covers: ['game/hive', 'game/nest.gd'] },
  }
  const loads = new Map([
    ['hive', new Set(['game/hive/queen.gd', 'game/hivemind.gd'])],
    ['nest', new Set<string>()],
  ])
  expect(
    affectedScenarios(
      ['game/hive/queen.gd', 'tests/scenarios/hive.gd', 'game/nest.gd', 'game/hivemind.gd'],
      recipes,
      () => loads,
      none,
    ),
  ).toEqual({
    scenarios: [
      {
        name: 'hive',
        files: ['game/hive/queen.gd', 'tests/scenarios/hive.gd', 'game/hivemind.gd'],
        why: ['covers', 'loads'],
      },
      { name: 'nest', files: ['game/hive/queen.gd', 'game/nest.gd'], why: ['covers'] },
    ],
    everyScenario: [],
    noScenario: [],
    sweeps: [],
  })
})

it('a sweep is never named, by its covers or by what it loads: it is listed apart by covers', () => {
  const recipes = {
    hive: { ...recipe, script: 'tests/scenarios/hive.gd', covers: ['game/hive/'] },
    nest: { ...recipe, script: 'tests/scenarios/nest.gd', covers: [] },
    shots: { ...recipe, script: 'tests/scenarios/shots.gd', covers: ['game/look/'], sweep: true },
  }
  let asked: string[] = []
  const loading = (checks: Readonly<Record<string, unknown>>) => {
    asked = Object.keys(checks)
    return new Map([
      ['hive', new Set(['game/lobby.gd', 'game/look/sky.gd', 'game/net.gd'])],
      ['nest', new Set(['game/lobby.gd', 'game/net.gd'])],
    ])
  }
  // A file both checks load is every scenario's, though the sweep never loads it.
  expect(
    affectedScenarios(
      ['game/look/sky.gd', 'game/lobby.gd', 'tests/scenarios/shots.gd', 'game/hive/a.gd'],
      recipes,
      loading,
      none,
    ),
  ).toEqual({
    scenarios: [
      {
        name: 'hive',
        files: ['game/look/sky.gd', 'game/lobby.gd', 'game/hive/a.gd'],
        why: ['loads', 'all', 'covers'],
      },
      { name: 'nest', files: ['game/lobby.gd'], why: ['all'] },
    ],
    everyScenario: ['game/lobby.gd'],
    everyScenarioFallback: 'all',
    noScenario: ['tests/scenarios/shots.gd'],
    sweeps: [{ name: 'shots', files: ['game/look/sky.gd', 'tests/scenarios/shots.gd'] }],
  })
  expect(asked).toEqual(['hive', 'nest'])
})

it('a file every scenario loads selects smoke and the recipes covering that file', async () => {
  const f = setup({
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: {
        manifest: 'tests/scenarios/recipes.json',
        runner: 'tests/scenarios/drive.gd',
        suites: { smoke: ['nest', 'hive', 'shots'] },
      },
    }),
    'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
    'game/lobby.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/hive.gd': 'extends Node\n',
    'tests/scenarios/nest.gd': 'extends Node\n',
    'tests/scenarios/sentry.gd': 'extends Node\n',
    'tests/scenarios/idle.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      hive: { ...recipe, script: 'tests/scenarios/hive.gd', covers: ['game/lobby.gd'] },
      nest: { ...recipe, script: 'tests/scenarios/nest.gd' },
      sentry: { ...recipe, script: 'tests/scenarios/sentry.gd', covers: ['game/'] },
      idle: { ...recipe, script: 'tests/scenarios/idle.gd' },
      shots: { ...recipe, script: 'tests/scenarios/sentry.gd', covers: ['game/'], sweep: true },
    }),
  })
  const files = ['game/lobby.gd']
  const result = await execute('scenario affected', { files }, f.ws.root)
  expect(result.data).toMatchObject({
    names: 'hive nest sentry',
    scenarios: [
      { name: 'hive', files, why: ['smoke', 'covers'] },
      { name: 'nest', files, why: ['smoke'] },
      { name: 'sentry', files, why: ['covers'] },
    ],
    everyScenario: files,
    everyScenarioFallback: 'smoke',
    noScenario: [],
    sweeps: [{ name: 'shots', files }],
  })
  const output = renderResult(result, f.ws.root)
  expect(output.split('\n')[0]).toMatch(
    /1 changed file .*loaded by every scenario.*added the smoke suite/iu,
  )
  expect(output).toContain('game/lobby.gd')
})

it('merge keeps the checks selected by shared-file discovery outside the smoke suite', () => {
  const lobby = 'game/lobby.gd'
  const smoke = ['nest']
  const recipes = {
    hive: { ...recipe, script: 'tests/scenarios/hive.gd', covers: ['game/'] },
    nest: { ...recipe, script: 'tests/scenarios/nest.gd', covers: [] },
  }
  const loads = new Map(Object.keys(recipes).map((name) => [name, new Set([lobby])]))
  const choice = chooseScenarios({
    paths: [lobby],
    smoke,
    smokeWhen: [],
    forced: false,
    sweeps: false,
    affected: (paths) => affectedScenarios(paths, recipes, () => loads, { ...none, smoke }),
  })
  expect(choice).toMatchObject({ suite: 'smoke', scenarios: ['hive', 'nest'] })
  expect(choice.reason).toContain(lobby)
})

it('a shared script names the scenarios whose scenes load it; one none loads says so', async () => {
  const f = setup({
    'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
    'game/lobby.gd': 'extends Node\n',
    'game/areas/area_layers.gd': 'class_name AreaLayers\nextends RefCounted\n',
    'game/unused.gd': 'extends Node\n',
    'levels/grey_box.tscn':
      '[gd_scene format=3]\n\n[ext_resource type="Script" path="res://game/areas/area_layers.gd" id="1"]\n',
    'docs/.gdignore': '',
    'docs/page.md': '# Page\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/areas.gd':
      'extends Node\nconst Box := preload("res://levels/grey_box.tscn")\n',
    'tests/scenarios/hotel.gd': 'extends Node\nvar layers: AreaLayers\n',
    'tests/scenarios/sentry.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      areas: { ...recipe, script: 'tests/scenarios/areas.gd' },
      hotel: { ...recipe, script: 'tests/scenarios/hotel.gd' },
      sentry: { ...recipe, script: 'tests/scenarios/sentry.gd' },
    }),
  })
  const files = ['game/areas/area_layers.gd', 'game/unused.gd', 'docs/page.md']
  const result = await execute('scenario affected', { files }, f.ws.root)
  expect(result.data).toMatchObject({
    names: 'areas hotel',
    scenarios: [
      { name: 'areas', files: ['game/areas/area_layers.gd'] },
      { name: 'hotel', files: ['game/areas/area_layers.gd'] },
    ],
    everyScenario: [],
    noScenario: ['game/unused.gd', 'docs/page.md'],
  })
})

it('a run reaches the folder a script scans, not the whole project, nor a res://<path> in a message', async () => {
  const f = setup({
    'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
    'game/lobby.gd': 'extends Node\n',
    'game/kinds.gd': 'class_name Kinds\nconst FOLDERS: PackedStringArray = ["res://items/"]\n',
    'items/torch.tscn': '[gd_scene format=3]\n',
    'levels/hotel.tscn': '[gd_scene format=3]\n',
    'tests/scenarios/drive.gd':
      'extends SceneTree\nfunc _init() -> void:\n\tprinterr("pass -- --driver res://<path>.gd")\n',
    'tests/scenarios/hud.gd': 'extends Node\nvar kinds: Kinds\n',
    'tests/scenarios/hotel.gd': 'extends Node\nconst Hotel := preload("res://levels/hotel.tscn")\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      hud: { ...recipe, script: 'tests/scenarios/hud.gd' },
      hotel: { ...recipe, script: 'tests/scenarios/hotel.gd' },
    }),
  })
  const files = ['items/torch.tscn', 'levels/hotel.tscn', 'game/lobby.gd']
  const result = await execute('scenario affected', { files }, f.ws.root)
  expect(result.data).toMatchObject({
    names: 'hud hotel',
    scenarios: [
      { name: 'hud', files: ['items/torch.tscn', 'game/lobby.gd'] },
      { name: 'hotel', files: ['levels/hotel.tscn', 'game/lobby.gd'] },
    ],
    everyScenario: ['game/lobby.gd'],
    noScenario: [],
  })
})

/** A checkout whose runner names a path it builds, so every check's run reaches every file. */
const reachingAll = {
  'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
  'game/lobby.gd': 'extends Node\n',
  'tests/scenarios/drive.gd':
    'extends SceneTree\nconst ANY := "res://" + OS.get_environment("ANY")\n',
  'tests/scenarios/hive.gd': 'extends Node\n',
  'tests/scenarios/nest.gd': 'extends Node\n',
  'tests/game/lobby_test.gd': 'extends GutTest\nconst Lobby := preload("res://game/lobby.gd")\n',
  'tests/scenarios/recipes.json': JSON.stringify({
    hive: { ...recipe, script: 'tests/scenarios/hive.gd', covers: ['tests/'] },
    nest: { ...recipe, script: 'tests/scenarios/nest.gd' },
  }),
}

it("a GUT test is no scenario's, though a run reaches it or a check covers its folder", async () => {
  const f = setup(reachingAll)
  const files = ['tests/game/lobby_test.gd', 'game/lobby.gd']
  const result = await execute('scenario affected', { files }, f.ws.root)
  expect(result.data).toMatchObject({
    names: 'hive nest',
    everyScenario: ['game/lobby.gd'],
    everyScenarioFallback: 'all',
    noScenario: ['tests/game/lobby_test.gd'],
  })
  expect(renderResult(result, f.ws.root).split('\n')[0]).toMatch(
    /loaded by every scenario.*no smoke suite.*added all check scenarios/u,
  )
})

it('a manifest change names the recipes whose entries it added or changed, since the base', async () => {
  const f = setup(reachingAll)
  const manifest = 'tests/scenarios/recipes.json'
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  const { hive, nest } = z
    .record(z.string(), z.looseObject({}))
    .parse(JSON.parse(reachingAll[manifest]))
  f.write(
    manifest,
    JSON.stringify(
      {
        shots: { ...recipe, script: 'tests/scenarios/hive.gd', sweep: true },
        nest: { ...nest, args: ['--seed', '2'] },
        hive,
      },
      null,
      2,
    ),
  )
  const changed = await execute('scenario affected', { changed: true }, f.ws.root)
  const edited = {
    names: 'nest',
    scenarios: [{ name: 'nest', files: [manifest], why: ['manifest'] }],
    everyScenario: [],
    noScenario: [],
    sweeps: [{ name: 'shots', files: [manifest] }],
  }
  expect(changed.data).toMatchObject(edited)
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Edit nest'])
  const since = await execute('scenario affected', { since: base }, f.ws.root)
  expect(since.data).toMatchObject(edited)
  // Removing a recipe leaves none to play.
  f.write(manifest, JSON.stringify({ nest: { ...nest, args: ['--seed', '2'] } }))
  const removed = await execute('scenario affected', { files: [manifest] }, f.ws.root)
  expect(removed.data).toMatchObject({ names: '', noScenario: [manifest], sweeps: [] })
})

it('a bare scenario affected refuses, naming --changed and --since, rather than read every file as changed', async () => {
  const f = setup(reachingAll)
  const bare = await execute('scenario affected', {}, f.ws.root)
  expect(bare.ok).toBe(false)
  expect(bare.error?.code).toBe('INVALID_ARGUMENT')
  expect(bare.error?.message).toMatch(/--changed.*--since/u)
  // An empty --since is no selection either.
  const empty = await execute('scenario affected', { since: '' }, f.ws.root)
  expect(empty.error?.code).toBe('INVALID_ARGUMENT')
})

it('a deleted script every run reached before (by a bare res://) affects every check, and scenario run --changed plays them', async () => {
  const f = setup({ ...reachingAll, 'game/old.gd': 'extends Node\n', 'notes.md': '# Notes\n' })
  git(f.ws.root, ['rm', '-q', 'game/old.gd'])
  const affected = await execute('scenario affected', { changed: true }, f.ws.root)
  const all = { files: ['game/old.gd'], why: ['all'] }
  expect(affected.data).toMatchObject({
    names: 'hive nest',
    scenarios: [
      { name: 'hive', ...all },
      { name: 'nest', ...all },
    ],
    everyScenario: ['game/old.gd'],
  })
  expect(z.looseObject({ note: z.string() }).parse(affected.data).note).toMatch(
    /1 changed file is loaded by every/u,
  )
  const plans = await execute('scenario run', { changed: true, plan: true }, f.ws.root)
  expect(
    z
      .array(z.looseObject({ name: z.string() }))
      .parse(plans.data)
      .map((plan) => plan.name),
  ).toEqual(['hive', 'nest'])
  // A deleted page reaches none, and says Godot loads none of it.
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Drop old.gd'])
  git(f.ws.root, ['rm', '-q', 'notes.md'])
  const page = await execute('scenario affected', { changed: true }, f.ws.root)
  expect(page.data).toMatchObject({ names: '', noScenario: ['notes.md'] })
  expect(z.looseObject({ note: z.string() }).parse(page.data).note).toMatch(
    /Godot loads none of: notes\.md/u,
  )
  const nothingRan = await execute('scenario run', { changed: true }, f.ws.root)
  expect(nothingRan).toMatchObject({
    ok: true,
    data: { runs: [], verdict: { outcome: 'nothing ran' } },
  })
})

it('a manifest new since HEAD names every recipe in it', async () => {
  const manifest = 'tests/scenarios/recipes.json'
  const runner = 'tests/scenarios/drive.gd'
  const f = setup({
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: { manifest, runner },
    }),
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/hive.gd': 'extends Node\n',
  })
  f.write(manifest, JSON.stringify({ hive: { ...recipe, script: 'tests/scenarios/hive.gd' } }))
  const result = await execute('scenario affected', { changed: true }, f.ws.root)
  expect(result.data).toMatchObject({
    names: 'hive',
    scenarios: [{ name: 'hive', why: ['manifest'] }],
  })
})

it('files every scenario loads are counted together, and a file Godot never loads is no scenario’s', async () => {
  const f = setup(reachingAll)
  f.write('game/lobby_two.gd', 'extends Node\n')
  f.write(
    'project.godot',
    '[autoload]\nLobby="*res://game/lobby.gd"\nTwo="*res://game/lobby_two.gd"\n',
  )
  const files = ['game/lobby.gd', 'game/lobby_two.gd', 'README.md']
  const result = await execute('scenario affected', { files }, f.ws.root)
  expect(result.data).toMatchObject({
    everyScenario: ['game/lobby.gd', 'game/lobby_two.gd'],
    noScenario: ['README.md'],
  })
  expect(renderResult(result, f.ws.root).split('\n')[0]).toMatch(/2 changed files are loaded/u)
})

it('a change beside a loaded file lists the files Godot never loads as no scenario’s', async () => {
  const f = setup(reachingAll)
  f.write('game/lobby.gd', 'extends Node\n# Edited.\n')
  f.write('README.md', '# Edited\n')
  const result = await execute('scenario affected', { changed: true }, f.ws.root)
  expect(result.data).toMatchObject({ noScenario: ['README.md'] })
})
