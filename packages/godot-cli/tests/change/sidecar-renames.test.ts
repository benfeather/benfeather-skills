// Git's rename guess on Godot's sidecars (.import, .uid), which share their importer's boilerplate.
import { repo, type Repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it } from 'vitest'

import { changeSet } from '../../src/change/change-set.ts'

/**
 * A Git LFS pointer: what a checkout holds for a model it hasn't fetched.
 * @param seed - The seed.
 * @returns A Git LFS pointer.
 */
const pointer = (seed: string) =>
  `version https://git-lfs.github.com/spec/v1\noid sha256:${seed.repeat(64).slice(0, 64)}\nsize ${seed.length * 4096}\n`

/**
 * A scene's import settings: boilerplate but for the source it names.
 * @param source - The source.
 * @returns A scene's import settings.
 */
const importOf = (source: string) =>
  `[remap]\n\nimporter="scene"\nimporter_version=1\ntype="PackedScene"\n\n[deps]\n\nsource_file="res://${source}"\n\n[params]\n\nnodes/root_type=""\nnodes/root_name=""\nnodes/apply_root_scale=true\nnodes/root_scale=1.0\nmeshes/ensure_tangents=true\nanimation/import=true\nanimation/fps=30\n`

/**
 * Each listed path with its difference, and a rename's old path.
 * @param r - The repositories.
 * @returns Each listed path with its difference, and a rename's old path.
 */
const listed = (r: Repo) =>
  changeSet(r.ws, { kind: 'since', ref: 'HEAD^' }).paths.map((c) =>
    c.from === undefined ? `${c.difference} ${c.path}` : `${c.difference} ${c.from} -> ${c.path}`,
  )

it('a deleted asset and an unrelated added one are not a move, though git pairs their sidecars', () => {
  const r = repo({
    'legs/stop.fbx': pointer('a'),
    'legs/stop.fbx.import': importOf('legs/stop.fbx'),
  })
  r.git(['rm', '-q', 'legs/stop.fbx', 'legs/stop.fbx.import'])
  r.write('body/start.fbx', pointer('b'))
  r.write('body/start.fbx.import', importOf('body/start.fbx'))
  r.commit('Replace the clip')

  expect(listed(r)).toEqual([
    'added body/start.fbx',
    'added body/start.fbx.import',
    'deleted legs/stop.fbx',
    'deleted legs/stop.fbx.import',
  ])
})

it('an asset moved with its sidecar is a move, the sidecar edited to name its new source', () => {
  const r = repo({
    'legs/stop.fbx': pointer('a'),
    'legs/stop.fbx.import': importOf('legs/stop.fbx'),
  })
  r.write('body/stop.fbx.import', importOf('body/stop.fbx'))
  r.git(['mv', 'legs/stop.fbx', 'body/stop.fbx'])
  r.git(['rm', '-q', 'legs/stop.fbx.import'])
  r.commit('Move the clip')

  expect(listed(r)).toEqual([
    'renamed legs/stop.fbx -> body/stop.fbx',
    'renamed legs/stop.fbx.import -> body/stop.fbx.import',
  ])
})
