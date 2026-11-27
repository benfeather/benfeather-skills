import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it, vi } from 'vitest'

import { reachOf, type Reach } from '../../src/change/reach.ts'
import { useFixtures } from '../support/fixtures.ts'
import { editing, godotProject, setOf, type Edit } from './project.ts'

const edit = editing(useFixtures())

/** The reach of the fixture's uncommitted change after `change`. */
function reachAfter(change: Edit, files = godotProject): Reach {
  const f = edit(change, files)
  return reachOf(f.ws, setOf(f))
}

/** The reach's kind and its reason, or the paths Godot loads. */
const said = (reach: Reach) =>
  reach.kind === 'paths'
    ? { kind: reach.kind, loaded: reach.loaded.map((change) => change.path) }
    : { kind: reach.kind, reason: reach.reason }

/** The reach in one line: its kind, then its reason or the paths Godot loads. */
const summary = (reach: Reach) =>
  reach.kind === 'paths'
    ? `paths: ${reach.loaded.map((change) => change.path).join(', ')}`
    : `${reach.kind}: ${reach.reason}`

it('a deleted script Godot could load reaches everything, naming it', () => {
  const reach = reachAfter({ git: [['rm', '-q', 'items/clock.gd']] })
  expect(summary(reach)).toMatch(/^everything: .*items\/clock\.gd.*deleted/u)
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

it("a submodule's new commit reaches everything, as the files it changes go unnamed", () => {
  const f = edit({})
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${head},vendor/rules`])
  git(f.ws.root, ['commit', '-qm', 'rules'])
  const reach = reachOf(f.ws, setOf(f, { kind: 'since', ref: head }))
  expect(summary(reach)).toMatch(/^everything: .*vendor\/rules.*submodule/u)
})

it.each(['docs/rules', '.vendor/rules'])(
  'a submodule bumped at %s, where Godot imports nothing, reaches nothing',
  (path) => {
    const f = edit({})
    const head = git(f.ws.root, ['rev-parse', 'HEAD'])
    git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${head},${path}`])
    git(f.ws.root, ['commit', '-qm', 'rules'])
    const reach = reachOf(f.ws, setOf(f, { kind: 'since', ref: head }))
    expect(summary(reach)).toMatch(new RegExp(`^empty: .*${path.replace('.', '\\.')}`, 'u'))
  },
)

it('a merge being committed reaches everything', () => {
  const body = { 'items/clock.gd': 'class_name Clock\nextends Node3D\n' }
  const f = edit({ write: body })
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${git(f.ws.root, ['rev-parse', 'HEAD'])}\n`)
  expect(summary(reachOf(f.ws, setOf(f)))).toMatch(/^everything: .*merge/u)
  // The pre-merge-commit hook runs before git writes MERGE_HEAD, so it signals the merge itself.
  vi.stubEnv('GODOT_DEV_CONCLUDING_MERGE', '1')
  const hooked = reachAfter({ write: body })
  vi.unstubAllEnvs()
  expect(summary(hooked)).toMatch(/^everything: .*merge/u)
})

it('an empty change set reaches nothing, giving the set its reason', () => {
  const f = edit({})
  const set = setOf(f)
  expect(said(reachOf(f.ws, set))).toEqual({ kind: 'empty', reason: set.emptyReason })
})

it('a deleted imported file or its sidecar reaches everything, as a path may load it', () => {
  const files = { ...godotProject, 'art/wall.png': 'png', 'art/wall.png.import': '[remap]\n' }
  const sidecar = reachAfter({ git: [['rm', '-q', 'art/wall.png.import']] }, files)
  expect(summary(sidecar)).toMatch(/^everything: .*deleted/u)
  const image = reachAfter({ git: [['rm', '-q', 'art/wall.png']] }, files)
  expect(summary(image)).toMatch(/^everything: .*deleted/u)
})
