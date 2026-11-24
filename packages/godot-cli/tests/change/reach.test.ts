import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { changeSet, git } from 'dev-runtime'
import { expect, it, vi } from 'vitest'

import { reachOf, type Reach } from '../../src/change/reach.ts'
import { useFixtures } from '../support/fixtures.ts'
import { godotProject } from './project.ts'

const fixture = useFixtures()

/** The reach of the fixture's uncommitted change after `edit`. */
function reachAfter(edit: (f: ReturnType<typeof fixture>) => void, files = godotProject): Reach {
  const f = fixture(files)
  edit(f)
  return reachOf(f.ws, changeSet(f.ws, { kind: 'uncommitted' }))
}

const everything = (reach: Reach) => (reach.kind === 'everything' ? reach.reason : undefined)
const loadedPaths = (reach: Reach) =>
  reach.kind === 'paths' ? reach.loaded.map((change) => change.path) : undefined

it('a deleted script Godot could load reaches everything, naming it', () => {
  const reach = reachAfter((f) => git(f.ws.root, ['rm', '-q', 'items/clock.gd']))
  expect(everything(reach)).toMatch(/items\/clock\.gd.*deleted/u)
})

it('a deleted file under a .gdignore or a deleted page of docs reaches nothing, naming them', () => {
  const reach = reachAfter((f) => git(f.ws.root, ['rm', '-q', 'docs/concept.gd', 'notes.md']))
  expect(reach.kind).toBe('empty')
  if (reach.kind !== 'empty') return
  expect(reach.reason).toMatch(/Godot loads none of/u)
  expect(reach.reason).toMatch(/docs\/concept\.gd/u)
  expect(reach.reason).toMatch(/notes\.md/u)
})

it('adding or removing a .gdignore reaches everything (#264)', () => {
  const removed = reachAfter((f) => git(f.ws.root, ['rm', '-q', 'docs/.gdignore']))
  expect(everything(removed)).toMatch(/docs\/\.gdignore/u)
  const added = reachAfter((f) => f.write('levels/.gdignore', ''))
  expect(everything(added)).toMatch(/levels\/\.gdignore/u)
})

it('a rename out of a .gdignore folder adds a file Godot loads, and nothing more', () => {
  const reach = reachAfter((f) => git(f.ws.root, ['mv', 'docs/concept.gd', 'levels/concept.gd']))
  expect(loadedPaths(reach)).toEqual(['levels/concept.gd'])
  // Back into it, the script Godot loaded is gone from it.
  const back = reachAfter((f) => git(f.ws.root, ['mv', 'items/clock.gd', 'docs/clock.gd']))
  expect(everything(back)).toMatch(/items\/clock\.gd/u)
})

it('a changed class_name or uid reaches everything; a changed body reaches its own path', () => {
  const renamed = reachAfter((f) => f.write('items/clock.gd', 'class_name Timer\nextends Node\n'))
  expect(everything(renamed)).toMatch(/items\/clock\.gd.*class_name/u)
  const uid = reachAfter((f) => f.write('items/torch.gd.uid', 'uid://lamp\n'))
  expect(everything(uid)).toMatch(/uid/u)
  const body = reachAfter((f) => f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n'))
  expect(loadedPaths(body)).toEqual(['items/clock.gd'])
})

it('a project file, GUT and a submodule reach everything', () => {
  const settings = reachAfter((f) => f.write('project.godot', '[application]\n'))
  expect(everything(settings)).toMatch(/project\.godot/u)
  const gut = reachAfter((f) => f.write('addons/gut/utils.gd', 'extends Node\n'))
  expect(everything(gut)).toMatch(/GUT/u)
  // A submodule's new commit (committed: a gitlink no checkout populates diffs only between commits).
  const f = fixture(godotProject)
  const head = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${head},vendor/rules`])
  git(f.ws.root, ['commit', '-qm', 'rules'])
  const submodule = reachOf(f.ws, changeSet(f.ws, { kind: 'between', from: head, to: 'HEAD' }))
  expect(everything(submodule)).toMatch(/vendor\/rules.*submodule/u)
})

it('a merge being committed reaches everything', () => {
  const marked = reachAfter((f) => {
    f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n')
    writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${git(f.ws.root, ['rev-parse', 'HEAD'])}\n`)
  })
  expect(everything(marked)).toMatch(/merge/u)
  // The pre-merge-commit hook runs before git writes MERGE_HEAD, so it signals the merge itself.
  vi.stubEnv('GODOT_DEV_CONCLUDING_MERGE', '1')
  const hooked = reachAfter((f) => f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n'))
  vi.unstubAllEnvs()
  expect(everything(hooked)).toMatch(/merge/u)
})

it('an empty change set reaches nothing, saying why', () => {
  const reach = reachAfter(() => undefined)
  expect(reach.kind).toBe('empty')
  if (reach.kind === 'empty') expect(reach.reason).toBe(reach.set.emptyReason)
})

it('a deleted imported file or its sidecar reaches everything, as a path may load it', () => {
  const files = { ...godotProject, 'art/wall.png': 'png', 'art/wall.png.import': '[remap]\n' }
  expect(
    everything(reachAfter((f) => git(f.ws.root, ['rm', '-q', 'art/wall.png.import']), files)),
  ).toMatch(/deleted/u)
  expect(everything(reachAfter((f) => git(f.ws.root, ['rm', '-q', 'art/wall.png']), files))).toMatch(
    /deleted/u,
  )
})
