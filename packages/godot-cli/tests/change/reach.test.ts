import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import type { ChangeSet } from '../../src/change/change-set.ts'
import { mark } from '../../src/change/mark.ts'
import { listed, reachOf, reachOfFiles, type Reach } from '../../src/change/reach.ts'
import { useFixtures } from '../support/fixtures.ts'
import { editing, godotProject, setOf, type Edit, type Fixture } from './project.ts'

const make = useFixtures()
const edit = editing(make)

/**
 * The reach of the fixture's uncommitted change after `change`.
 * @param change - The change.
 * @param files - The files.
 * @returns The reach of the fixture's uncommitted change after `change`.
 */
function reachAfter(change: Edit, files = godotProject): Reach {
  const f = edit(change, files)
  return reachOf(f.ws, setOf(f))
}

/**
 * The reach's kind and its reason, or the paths Godot loads.
 * @param reach - The reach.
 * @returns The reach's kind and its reason, or the paths Godot loads.
 */
const said = (reach: Reach) =>
  reach.kind === 'paths'
    ? { kind: reach.kind, loaded: reach.loaded.map((change) => change.path) }
    : { kind: reach.kind, reason: reach.reason }

/**
 * The reach in one line: its kind, then its reason or the paths Godot loads.
 * @param reach - The reach.
 * @returns The reach in one line.
 */
const summary = (reach: Reach) =>
  reach.kind === 'paths'
    ? `paths: ${reach.loaded.map((change) => change.path).join(', ')}`
    : `${reach.kind}: ${reach.reason}`

it('a deleted script a kept file names reaches its own path, judged by the graph before it went', () => {
  const reach = reachAfter({ git: [['rm', '-q', 'items/clock.gd']] })
  // tests/clock_test.gd names its class; select.test.ts shows it alone is picked.
  expect(said(reach)).toEqual({ kind: 'paths', loaded: ['items/clock.gd'] })
})

it('a deleted file under a .gdignore or a deleted page of docs reaches nothing, naming them', () => {
  const reach = reachAfter({ git: [['rm', '-q', 'docs/concept.gd', 'notes.md']] })
  expect(summary(reach)).toMatch(/^empty: Godot loads none of: .*docs\/concept\.gd.*notes\.md/u)
})

it('adding or removing a .gdignore reaches everything (#264)', () => {
  const removed = reachAfter({ git: [['rm', '-q', 'docs/.gdignore']] })
  expect(summary(removed)).toMatch(/^everything: .*docs\/\.gdignore/u)
  const added = reachAfter({ write: { 'levels/.gdignore': '' } })
  expect(summary(added)).toMatch(/^everything: .*levels\/\.gdignore/u)
})

it('a .gdignore that comes or goes with its whole folder reaches nothing (#257)', () => {
  const gone = reachAfter({ git: [['rm', '-q', '-r', 'docs']] })
  expect(summary(gone)).toMatch(/^empty: Godot loads none of: .*docs\/\.gdignore/u)
  const fresh = reachAfter({ write: { 'art/.gdignore': '', 'art/sketch.gd': 'extends Node\n' } })
  expect(summary(fresh)).toMatch(/^empty: Godot loads none of: .*art\/\.gdignore/u)
})

it('a rename out of a .gdignore folder adds a file Godot loads; one into it takes one away', () => {
  const out = reachAfter({ git: [['mv', 'docs/concept.gd', 'levels/concept.gd']] })
  expect(said(out)).toEqual({ kind: 'paths', loaded: ['levels/concept.gd'] })
  const back = reachAfter({ git: [['mv', 'items/clock.gd', 'docs/clock.gd']] })
  expect(summary(back)).toMatch(/^everything: .*items\/clock\.gd/u)
})

it('a changed class_name or uid reaches everything; a changed body reaches its own path', () => {
  const renamed = reachAfter({ write: { 'items/clock.gd': 'class_name Timer\nextends Node\n' } })
  expect(summary(renamed)).toMatch(/^everything: .*items\/clock\.gd.*class_name/u)
  const uid = reachAfter({ write: { 'items/torch.gd.uid': 'uid://lamp\n' } })
  expect(summary(uid)).toMatch(/^everything: .*uid/u)
  const body = reachAfter({ write: { 'items/clock.gd': 'class_name Clock\nextends Node3D\n' } })
  expect(said(body)).toEqual({ kind: 'paths', loaded: ['items/clock.gd'] })
})

it('a project file and GUT reach everything', () => {
  const settings = reachAfter({ write: { 'project.godot': '[application]\n' } })
  expect(summary(settings)).toMatch(/^everything: .*project\.godot/u)
  const gut = reachAfter({ write: { 'addons/gut/utils.gd': 'extends Node\n' } })
  expect(summary(gut)).toMatch(/^everything: .*GUT/u)
})

/**
 * Commits a submodule at `path`, pointing at HEAD, and returns the commit that adds it.
 * @param f - The fixture.
 * @param path - The path.
 * @returns The text.
 */
function withSubmodule(f: Readonly<{ ws: Fixture['ws'] }>, path: string): string {
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${head},${path}`])
  git(f.ws.root, ['commit', '-qm', 'submodule'])
  return git(f.ws.root, ['rev-parse', 'HEAD'])
}

/**
 * Stages the submodule at `path`, never checked out, moved to the commit `to`.
 * @param f - The fixture.
 * @param path - The path.
 * @param to - Where it ends.
 * @returns What it gives.
 */
const bump = (f: Readonly<{ ws: Fixture['ws'] }>, path: string, to: string) =>
  git(f.ws.root, ['update-index', '--cacheinfo', `160000,${to},${path}`])

/**
 * The staged reach and the reach since `ref` (the working tree's), each in one line.
 * @param f - The fixture.
 * @param ref - The git reference.
 * @returns The staged reach and the reach since `ref`.
 */
const stagedAndSince = (f: Readonly<{ ws: Fixture['ws'] }>, ref: string) =>
  [setOf(f, { kind: 'staged' }), setOf(f, { kind: 'since', ref })].map((set) =>
    summary(reachOf(f.ws, set)),
  )

it("a submodule's new commit reaches everything, as the files it changes go unnamed", () => {
  const f = edit({})
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  const added = withSubmodule(f, 'vendor/rules')
  const reach = reachOf(f.ws, setOf(f, { kind: 'since', ref: head }))
  expect(summary(reach)).toMatch(/^everything: .*vendor\/rules.*submodule/u)
  bump(f, 'vendor/rules', added)
  git(f.ws.root, ['commit', '-qm', 'bump'])
  expect(summary(reachOf(f.ws, setOf(f, { kind: 'since', ref: added })))).toMatch(
    /^everything: .*vendor\/rules.*submodule/u,
  )
})

it('a submodule bumped as a .gdignore comes over it reaches everything, as Godot imported it before', () => {
  const f = edit({})
  const added = withSubmodule(f, 'vendor/assets')
  bump(f, 'vendor/assets', added)
  mkdirSync(join(f.ws.root, 'vendor'))
  writeFileSync(join(f.ws.root, 'vendor/.gdignore'), '')
  git(f.ws.root, ['add', 'vendor/.gdignore'])
  for (const reach of stagedAndSince(f, added))
    expect(reach).toMatch(/^everything: .*vendor\/assets.*submodule/u)
})

it('a submodule bumped as its .gdignore goes reaches everything, as Godot imports it after', () => {
  const f = edit({}, { ...godotProject, 'vendor/.gdignore': '' })
  const added = withSubmodule(f, 'vendor/assets')
  bump(f, 'vendor/assets', added)
  git(f.ws.root, ['rm', '-q', 'vendor/.gdignore'])
  for (const reach of stagedAndSince(f, added))
    expect(reach).toMatch(/^everything: .*vendor\/assets.*submodule/u)
})

it.each(['docs/rules', '.vendor/rules', 'tests/fixtures/rules'])(
  'a submodule added, bumped or removed at %s, where Godot imports nothing, reaches nothing',
  (path) => {
    const f = edit({}, { ...godotProject, 'tests/fixtures/.gdignore': '' })
    const head = git(f.ws.root, ['rev-parse', 'HEAD'])
    const added = withSubmodule(f, path)
    expect(summary(reachOf(f.ws, setOf(f, { kind: 'since', ref: head })))).toMatch(/^empty: /u)
    bump(f, path, added)
    git(f.ws.root, ['commit', '-qm', 'bump'])
    const bumped = reachOf(f.ws, setOf(f, { kind: 'since', ref: added }))
    expect(summary(bumped)).toMatch(new RegExp(`^empty: .*${path.replace('.', '\\.')}`, 'u'))
    git(f.ws.root, ['update-index', '--force-remove', path])
    expect(summary(reachOf(f.ws, setOf(f, { kind: 'staged' })))).toMatch(/^empty: /u)
  },
)

it('a merge being committed reaches everything', () => {
  const body = { 'items/clock.gd': 'class_name Clock\nextends Node3D\n' }
  const f = edit({ write: body })
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${git(f.ws.root, ['rev-parse', 'HEAD'])}\n`)
  expect(summary(reachOf(f.ws, setOf(f)))).toMatch(/^everything: .*merge/u)
  // The pre-merge-commit hook runs before git writes MERGE_HEAD, so it signals the merge itself.
  vi.stubEnv('GODOT_CLI_CONCLUDING_MERGE', '1')
  const hooked = reachAfter({ write: body })
  vi.unstubAllEnvs()
  expect(summary(hooked)).toMatch(/^everything: .*merge/u)
})

it('an empty change set reaches nothing, giving the set its reason', () => {
  const f = edit({})
  const set = setOf(f)
  expect(said(reachOf(f.ws, set))).toEqual({ kind: 'empty', reason: set.emptyReason })
})

/**
 * The project with an imported image, named by a level's scene when `named`.
 * @param named - What it is named.
 * @returns The project with an imported image, named by a level's scene when `named`.
 */
const withArt = (named: boolean) => ({
  ...godotProject,
  'art/wall.png': 'png',
  'art/wall.png.import': '[remap]\n',
  ...(named
    ? {
        'levels/hall.tscn':
          '[gd_scene format=3]\n\n[ext_resource type="Texture2D" path="res://art/wall.png" id="1"]\n',
      }
    : {}),
})

it('a deleted imported file, or its sidecar, a kept scene named reaches its own path (#454)', () => {
  const files = withArt(true)
  const image = reachAfter({ git: [['rm', '-q', 'art/wall.png', 'art/wall.png.import']] }, files)
  expect(said(image)).toEqual({ kind: 'paths', loaded: ['art/wall.png', 'art/wall.png.import'] })
  // The sidecar follows its source, which the scene names.
  const sidecar = reachAfter({ git: [['rm', '-q', 'art/wall.png.import']] }, files)
  expect(said(sidecar)).toEqual({ kind: 'paths', loaded: ['art/wall.png.import'] })
})

it('a deleted imported file no remaining file named reaches nothing, saying so (#454)', () => {
  const lone = reachAfter(
    { git: [['rm', '-q', 'art/wall.png', 'art/wall.png.import']] },
    withArt(false),
  )
  expect(said(lone)).toEqual({
    kind: 'empty',
    reason:
      'art/wall.png, art/wall.png.import were deleted, and no remaining file referenced them before the change; change a file it loads, or name what to run',
  })
  // Deleted with the only scene naming it, it is named by no file that stays.
  const both = reachAfter(
    { git: [['rm', '-q', 'art/wall.png', 'levels/hall.tscn', 'notes.md']] },
    withArt(true),
  )
  expect(summary(both)).toBe(
    'empty: Godot loads none of: notes.md; art/wall.png, levels/hall.tscn were deleted, and no remaining file referenced them before the change; change a file it loads, or name what to run',
  )
})

it('a moved imported file still reaches everything, as a path may load it', () => {
  const moved = reachAfter(
    {
      git: [
        ['mv', 'art/wall.png', 'art/brick.png'],
        ['mv', 'art/wall.png.import', 'art/brick.png.import'],
      ],
    },
    withArt(true),
  )
  expect(summary(moved)).toMatch(/^everything: art\/wall\.png.* was moved to art\/brick\.png/u)
})

it('paths in words name the first five and count the rest', () => {
  expect(listed(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e and 2 more')
  expect(listed(['a', 'b'])).toBe('a, b')
})

it('a script a run could load turned into a link reaches everything', () => {
  const f = make(godotProject)
  rmSync(join(f.ws.root, 'items/clock.gd'))
  symlinkSync('torch.gd', join(f.ws.root, 'items/clock.gd'))
  expect(summary(reachOf(f.ws, setOf(f)))).toBe(
    'everything: items/clock.gd changed from a file to a link',
  )
})

it('a script with no text before that declares a class now reaches everything', () => {
  const f = make(godotProject)
  const set: ChangeSet = {
    source: { kind: 'uncommitted' },
    paths: [
      { path: 'items/clock.gd', difference: 'modified', entry: { before: 'file', after: 'file' } },
    ],
    merging: [],
    said: 'the uncommitted change',
    heldBefore: () => true,
    text: (_path, side) => (side === 'before' ? undefined : 'class_name Clock\nextends Node\n'),
  }
  expect(summary(reachOfFiles(f.ws, set))).toMatch(/^everything: .*changes its class_name/u)
})

it('a deleted script a run could load, from a mark that kept only its digest, reaches everything', () => {
  const f = make(godotProject)
  f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n')
  const before = mark(f.ws)
  rmSync(join(f.ws.root, 'items/clock.gd'))
  const reach = reachOf(f.ws, setOf(f, { kind: 'between', from: before, to: 'worktree' }))
  expect(summary(reach)).toBe('everything: items/clock.gd was deleted, and a run could load it')
})
