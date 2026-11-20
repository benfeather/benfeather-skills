// A text-route fixture: a project whose level.tscn instances old.tscn at Gun, replaced in process.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Result } from 'dev-runtime'

import { useFixtures } from './fixtures.ts'
import { inProcess } from './in-process.ts'

export const original = `[gd_scene format=3]

[ext_resource type="PackedScene" path="res://old.tscn" id="1_old"]

[node name="Level" type="Node3D"]

[node name="Gun" parent="." instance=ExtResource("1_old")]
`
export const root3D = '[gd_scene format=3]\n\n[node name="Root" type="Node3D"]\n'
const create = useFixtures()

/** A fixture project with the level scene's path, its text, and a text-route replace of Gun. */
export type TextProject = ReturnType<typeof create> & {
  readonly file: string
  readonly contents: () => string
  readonly replace: (newScene?: string) => Promise<Result>
}

/** A glTF scene Godot imports as a scene, with its importer's uid. */
export const importedRifle = {
  'rifle.glb': 'glTF',
  'rifle.glb.import': '[remap]\n\nimporter="scene"\nuid="uid://rifle"\n',
} satisfies Readonly<Record<string, string>>

/** A project with the files beside level.tscn (`source`), and its replace call. */
export function project(
  files: Readonly<Record<string, string>> = {},
  source = original,
): TextProject {
  const repo = create({
    'project.godot': 'config_version=5\n',
    'level.tscn': source,
    'old.tscn': root3D,
    'new.tscn': root3D,
    ...files,
  })
  const file = join(repo.ws.root, 'level.tscn')
  return {
    ...repo,
    file,
    contents: (): string => readFileSync(file, 'utf8'),
    replace: (newScene = 'new.tscn'): Promise<Result> =>
      inProcess(
        repo.ws.root,
        'scene replace-instance',
        {
          scene: 'level.tscn',
          node: 'Gun',
          newScene,
        },
        process.env,
      ),
  }
}

/** A scene whose root instances the scene at `path`. */
export function instances(path: string, uid = ''): string {
  return `[gd_scene format=3]
[ext_resource type="PackedScene"${uid} path="${path}" id="1_part"]
[node name="Root" type="Node3D"]
[node name="Part" parent="." instance=ExtResource("1_part")]
`
}

/** A scene that inherits the scene at `path`. */
export const inherited = (path: string): string =>
  instances(path).replace(
    '[node name="Root" type="Node3D"]\n[node name="Part" parent="."',
    '[node name="Root"',
  )
