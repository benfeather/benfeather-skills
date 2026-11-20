import {
  chmodSync,
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import {
  importedRifle,
  inherited,
  instances,
  original,
  project,
  root3D,
} from '../support/text-project.ts'

it('keeps an old resource still named by a spaced reference', async () => {
  const spare = '[node name="Spare" parent="." instance = ExtResource( "1_old" )]'
  const repo = project(
    {},
    original.replace('ExtResource("1_old")', 'ExtResource( "1_old" )') + spare,
  )
  expect((await repo.replace()).error).toBeNull()
  expect(repo.contents()).toContain(spare)
  expect(repo.contents()).toContain('path="res://old.tscn" id="1_old"')
})

it('ignores resource-like text inside strings and comments', async () => {
  const source =
    original + 'metadata/label = "ExtResource( \\"1_old\\" )"\n; ExtResource("1_old")\n'
  const repo = project({}, source)
  expect((await repo.replace()).error).toBeNull()
  expect(repo.contents()).not.toContain('path="res://old.tscn"')
})

it('quotes paths that contain a quote', async () => {
  const path = 'r"ifle.tscn'
  const repo = project({ [path]: root3D })
  expect((await repo.replace(path)).error).toBeNull()
  expect(repo.contents()).toContain(String.raw`path="res://r\"ifle.tscn"`)
})

it('escapes a backslash in the target path and reuses the resulting declaration', async () => {
  const path = String.raw`r\ifle.tscn`
  const repo = project({ [path]: root3D })
  expect((await repo.replace(path)).error).toBeNull()
  const edited = repo.contents()
  expect(edited).toContain(String.raw`path="res://r\\ifle.tscn"`)
  expect((await repo.replace(path)).error).toBeNull()
  expect(repo.contents()).toBe(edited)
})

it.each(['\n', '\r\n'])(
  'removes an unused declaration with its line break (%j)',
  async (newline) => {
    const declaration = '[ext_resource type="PackedScene" path="res://new.tscn" id="2_new"]'
    const source = original.replace('[node name="Level"', declaration + '\n\n[node name="Level"')
    const repo = project({}, source.replaceAll('\n', newline))
    expect((await repo.replace()).error).toBeNull()
    const expected = original
      .replace(/^\[ext_resource[^\n]*\]/mu, declaration)
      .replace('ExtResource("1_old")', 'ExtResource("2_new")')
      .replaceAll('\n', newline)
    expect(repo.contents()).toBe(expected)
  },
)

it.each([
  ['PackedScene', ' uid="uid://b"'],
  ['Resource', ''],
])('skips an incompatible %s declaration for the target path', async (type, uid) => {
  const source = original.replace(
    '[node name="Level"',
    `[ext_resource type="${type}"${uid} path="res://new.tscn" id="2_conflict"]\n\n[node name="Level"`,
  )
  const repo = project({}, source)
  expect((await repo.replace()).error).toBeNull()
  expect(repo.contents()).toMatch(/type="PackedScene" path="res:\/\/new\.tscn" id="(?!2_conflict)/u)
  expect(repo.contents()).not.toContain('instance=ExtResource("2_conflict")')
})

function registerUID(root: string, resource: string) {
  const path = Buffer.from(resource)
  const cache = Buffer.alloc(16 + path.length)
  cache.writeUInt32LE(1)
  cache.writeBigUInt64LE(1n, 4)
  cache.writeUInt32LE(path.length, 12)
  path.copy(cache, 16)
  writeFileSync(join(root, '.godot/uid_cache.bin'), cache)
}

it('uses a registered uid before the dependency’s stale path', async () => {
  const repo = project({ 'new.tscn': instances('res://old.tscn', ' uid="uid://b"') })
  registerUID(repo.ws.root, 'res://level.tscn')
  expect((await repo.replace()).error?.code).toBe('SCENE_CYCLE')
  expect(repo.contents()).toBe(original)
})

it('uses the path when the new scene’s declared uid is registered to another file', async () => {
  const repo = project({ 'new.tscn': root3D.replace('format=3', 'format=3 uid="uid://b"') })
  registerUID(repo.ws.root, 'res://level.tscn')
  expect((await repo.replace()).error).toBeNull()
  expect(repo.contents()).toContain('[ext_resource type="PackedScene" path="res://new.tscn"')
})

it('replaces the complete file so an open descriptor retains the original', async () => {
  const repo = project()
  chmodSync(repo.file, 0o640)
  const descriptor = openSync(repo.file, 'r')
  try {
    expect((await repo.replace()).error).toBeNull()
    expect(readFileSync(descriptor, 'utf8')).toBe(original)
    expect(statSync(repo.file).mode & 0o777).toBe(0o640)
    expect(repo.contents()).toContain('path="res://new.tscn"')
  } finally {
    closeSync(descriptor)
  }
})

it('writes through a scratch folder that git ignores and leaves it empty', async () => {
  const repo = project()
  expect((await repo.replace()).error).toBeNull()
  expect(readFileSync(join(repo.ws.root, '.tmp/.gitignore'), 'utf8')).toBe('*\n')
  expect(readdirSync(join(repo.ws.root, '.tmp/scene-replace'))).toEqual([])
})

it('refuses a read-only scene instead of replacing its inode', async () => {
  const repo = project()
  chmodSync(repo.file, 0o444)
  expect((await repo.replace()).error?.message).toContain('EACCES')
  expect(repo.contents()).toBe(original)
})

it('checks nested and inherited children against their scene definitions', async () => {
  const source =
    original +
    `
[node name="Exists" parent="Gun/Part"]
visible = false
[node name="Missing" parent="Gun/Part"]
visible = false
[node name="Inherited" parent="Gun"]
visible = false
`
  const repo = project(
    {
      'new.tscn': inherited('res://base.tscn'),
      'base.tscn':
        instances('parts/deep.tscn') + '[node name="Inherited" parent="." type="Node3D"]\n',
      'parts/deep.tscn': root3D + '[node name="Exists" parent="." type="Node3D"]\n',
    },
    source,
  )
  expect((await repo.replace()).data).toMatchObject({ lost: ['Part/Missing'] })
})

it('reports an opaque nested instance separately from definitely missing nodes', async () => {
  const source =
    original +
    `
[node name="Unknown" parent="Gun/Part"]
visible = false
[node name="Missing" parent="Gun"]
visible = false
`
  const repo = project({ ...importedRifle, 'new.tscn': instances('res://rifle.glb') }, source)
  expect((await repo.replace()).data).toMatchObject({
    lost: ['Missing'],
    unknownPaths: ['Part/Unknown'],
  })
})
