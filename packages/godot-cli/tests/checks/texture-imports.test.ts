// assets audit's 3D texture check: a texture a model or a 3D material uses, whose .import still
// waits on 3D detection, which a headless import can't run, so the first editor to show it
// rewrites the .import (#187).
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { textureAudit } from '../../src/checks/texture-imports.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

const credits = JSON.stringify({
  Someone: {
    items: { Kit: { files: ['res://kit/'], licence: 'CC0 1.0', origin: 'made' } },
  },
})
/**
 * A texture's .import as a headless import writes it, or as the editor rewrites it.
 * @param path - The path.
 * @param options - Its options.
 * @param options.waiting - The waiting.
 * @param options.extracted - The extracted.
 * @returns A texture's .import as a headless import writes it, or as the editor rewrites it.
 */
function textureImport(path: string, { waiting = true, extracted = false } = {}): string {
  return [
    '[remap]',
    '',
    'importer="texture"',
    'type="CompressedTexture2D"',
    ...(extracted
      ? ['generator_parameters={', '"md5": "6dac94dfcc51f384a0c5950bbc58fad0"', '}']
      : []),
    '',
    '[deps]',
    '',
    `source_file="res://${path}"`,
    '',
    '[params]',
    '',
    `compress/mode=${waiting ? 0 : 2}`,
    'mipmaps/generate=true',
    `detect_3d/compress_to=${waiting ? 1 : 0}`,
    '',
  ].join('\n')
}
/**
 * A binary glTF holding only its JSON chunk.
 * @param json - The json.
 * @returns A binary glTF holding only its JSON chunk.
 */
function glb(json: unknown): Buffer {
  const text = Buffer.from(JSON.stringify(json))
  const chunk = Buffer.concat([text, Buffer.alloc((-text.length % 4) & 3, 0x20)])
  const header = Buffer.alloc(20)
  header.write('glTF', 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(20 + chunk.length, 8)
  header.writeUInt32LE(chunk.length, 12)
  header.write('JSON', 16)
  return Buffer.concat([header, chunk])
}
const fix =
  'set compress/mode=2, mipmaps/generate=true and detect_3d/compress_to=0 (a normal map also compress/normal_map=1, roughness/mode=1 and roughness/src_normal its own res:// path), as an editor writes it, then import'
const problem = (path: string, user: string) =>
  `${path}.import: ${user} uses it in 3D, but it says detect_3d/compress_to=1, so the first editor to show it rewrites it: ${fix}`

it('a texture a model import extracted fails while it waits on 3D detection', () => {
  const f = setup({
    'assets/credits/credits.json': credits,
    'kit/chair_worn.glb': 'fixture',
    'kit/chair_worn_normal.png': 'fixture',
    'kit/chair_worn_normal.png.import': textureImport('kit/chair_worn_normal.png', {
      extracted: true,
    }),
  })
  expect(textureAudit(f.ws)).toEqual([problem('kit/chair_worn_normal.png', 'kit/chair_worn.glb')])
  f.write(
    'kit/chair_worn_normal.png.import',
    textureImport('kit/chair_worn_normal.png', { extracted: true, waiting: false }),
  )
  expect(textureAudit(f.ws)).toEqual([])
})
it("an add-on's textures pass the audit: add-ons are vendored, as the credits audit had it", () => {
  const f = setup({
    'assets/credits/credits.json': credits,
    'addons/kit/chair.glb': 'fixture',
    'addons/kit/chair_normal.png': 'fixture',
    'addons/kit/chair_normal.png.import': textureImport('addons/kit/chair_normal.png', {
      extracted: true,
    }),
  })
  expect(textureAudit(f.ws)).toEqual([])
})
it('a texture a .gltf or .glb names by uri fails; a pointer or broken model is skipped', () => {
  const f = setup({
    'assets/credits/credits.json': credits,
    'kit/textures/bark tree.png': 'fixture',
    'kit/textures/bark tree.png.import': textureImport('kit/textures/bark tree.png'),
    'kit/leaves.png': 'fixture',
    'kit/leaves.png.import': textureImport('kit/leaves.png'),
    'kit/models/tree.gltf': JSON.stringify({
      images: [{ uri: '../textures/bark%20tree.png' }, { uri: 'data:image/png;base64,AA==' }],
    }),
    'kit/pointer.glb': 'version https://git-lfs.github.com/spec/v1\n',
    'kit/broken.gltf': '{',
  })
  writeFileSync(join(f.ws.root, 'kit/bush.glb'), glb({ images: [{ uri: 'leaves.png' }] }))
  expect(textureAudit(f.ws)).toEqual([
    problem('kit/leaves.png', 'kit/bush.glb'),
    problem('kit/textures/bark tree.png', 'kit/models/tree.gltf'),
  ])
})
it('a texture a 3D material uses fails; one a resource or a 2D shader uses passes', () => {
  const f = setup({
    'assets/credits/credits.json': credits,
    ...Object.fromEntries(
      ['albedo', 'mask', 'icon', 'sprite'].flatMap((name) => [
        [`kit/${name}.png`, 'fixture'],
        [`kit/${name}.png.import`, textureImport(`kit/${name}.png`)],
      ]),
    ),
    'kit/wear.gdshader': 'shader_type spatial;\n',
    'kit/flat.gdshader': 'shader_type canvas_item;\n',
    'kit/crate.tscn': [
      '[gd_scene format=3]',
      '',
      '[ext_resource type="Texture2D" path="res://kit/albedo.png" id="1_a"]',
      '[ext_resource type="Shader" path="res://kit/wear.gdshader" id="2_s"]',
      '[ext_resource type="Texture2D" path="res://kit/mask.png" id="3_m"]',
      '[ext_resource type="Shader" path="res://kit/flat.gdshader" id="4_f"]',
      '[ext_resource type="Texture2D" path="res://kit/sprite.png" id="5_p"]',
      '',
      '[sub_resource type="StandardMaterial3D" id="M_a"]',
      'albedo_texture = ExtResource("1_a")',
      '',
      '[sub_resource type="ShaderMaterial" id="M_w"]',
      'shader = ExtResource("2_s")',
      'shader_parameter/mask = ExtResource("3_m")',
      '',
      '[sub_resource type="ShaderMaterial" id="M_f"]',
      'shader = ExtResource("4_f")',
      'shader_parameter/sprite = ExtResource("5_p")',
      '',
      '[node name="Crate" type="Node3D"]',
      '',
    ].join('\n'),
    'kit/crate_kind.tres': [
      '[gd_resource type="Resource" script_class="ItemKind" format=3]',
      '',
      '[ext_resource type="Texture2D" path="res://kit/icon.png" id="1_i"]',
      '',
      '[resource]',
      'picture = ExtResource("1_i")',
      '',
    ].join('\n'),
  })
  expect(textureAudit(f.ws)).toEqual([
    problem('kit/albedo.png', 'kit/crate.tscn'),
    problem('kit/mask.png', 'kit/crate.tscn'),
  ])
})
it('a material resource and a shader of its own scene count as 3D materials', () => {
  const f = setup({
    'assets/credits/credits.json': credits,
    'kit/rust.png': 'fixture',
    'kit/rust.png.import': textureImport('kit/rust.png'),
    'kit/grime.png': 'fixture',
    'kit/grime.png.import': textureImport('kit/grime.png'),
    'kit/rust.tres': [
      '[gd_resource type="ORMMaterial3D" format=3]',
      '',
      '[ext_resource type="Texture2D" path="res://kit/rust.png" id="1_r"]',
      '',
      '[resource]',
      'orm_texture = ExtResource("1_r")',
      '',
    ].join('\n'),
    'kit/grime.tres': [
      '[gd_resource type="ShaderMaterial" format=3]',
      '',
      '[ext_resource type="Texture2D" path="res://kit/grime.png" id="1_g"]',
      '',
      '[sub_resource type="Shader" id="S_g"]',
      'code = "shader_type spatial;',
      'void fragment() {}"',
      '',
      '[resource]',
      'shader = SubResource("S_g")',
      'shader_parameter/grime = ExtResource("1_g")',
      '',
    ].join('\n'),
  })
  expect(textureAudit(f.ws)).toEqual([
    problem('kit/grime.png', 'kit/grime.tres'),
    problem('kit/rust.png', 'kit/rust.tres'),
  ])
})
it('an extracted texture names the longest model its name starts, or none; each user is named once', () => {
  const waitingPng = (path: string, extracted = false) => ({
    [path]: 'fixture',
    [`${path}.import`]: textureImport(path, { extracted }),
  })
  const scene = (lines: readonly string[]) =>
    ['[gd_scene format=3]', ...lines, '[node name="Root" type="Node3D"]', ''].join('\n')
  const material = (texture: string) => [
    `[ext_resource type="Texture2D" path="res://${texture}" id="1_t"]`,
    '[sub_resource type="StandardMaterial3D" id="M"]',
    'albedo_texture = ExtResource("1_t")',
    'normal_texture = ExtResource("9_undeclared")',
  ]
  const f = setup({
    'assets/credits/credits.json': credits,
    ...waitingPng('kit/rock_big_albedo.png', true),
    ...waitingPng('kit/lone_albedo.png', true),
    ...waitingPng('kit/moss.png'),
    ...waitingPng('kit/lichen.png'),
    'kit/rock.glb': 'fixture',
    'kit/rock_big.glb': 'fixture',
    'kit/bare.gltf': '{}',
    'kit/a.tscn': scene(material('kit/moss.png')),
    'kit/b.tscn': scene(material('kit/moss.png')),
    'kit/c.tscn': scene([
      '[ext_resource type="Shader" path="res://kit/gone.gdshader" id="1_s"]',
      `[ext_resource type="Texture2D" path="res://kit/lichen.png" id="2_l"]`,
      '[sub_resource type="ShaderMaterial" id="M_gone"]',
      'shader = ExtResource("1_s")',
      'shader_parameter/a = ExtResource("2_l")',
      '[sub_resource type="ShaderMaterial" id="M_unknown"]',
      'shader = SubResource("S_missing")',
      'shader_parameter/b = ExtResource("2_l")',
    ]),
  })
  expect(textureAudit(f.ws)).toEqual([
    problem('kit/lone_albedo.png', 'a model it was extracted from'),
    problem('kit/moss.png', 'kit/a.tscn'),
    problem('kit/rock_big_albedo.png', 'kit/rock_big.glb'),
  ])
})
