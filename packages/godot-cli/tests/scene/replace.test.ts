// scene replace-instance: the .tscn text route on fixture scenes, and the editor route's bridge calls
// with godotCall replaced, as a fake editor can't host the toolkit.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import type { Call } from '../../src/mcp/mcp.ts'
import { replaceInstanceText } from '../../src/text-route/replace-instance-text.ts'
import { editorProject } from '../support/editor-project.ts'
import { bundled, helperPaths, preloads, shipped, stamp } from '../support/extension-project.ts'
import { humanEditor } from '../support/fakes.ts'
import { inProcess } from '../support/in-process.ts'

const replaceTool = 'godot_dev_editor_replace_instance'
const calls: Call[][] = []
/** The res:// script whose script_check reports it invalid, or null. */
let invalid: string | null = null
/** Whether the fake editor answers a batch without its script_check results. */
let dropChecks = false
/** The commands the fake editor's extensions_refresh lists; none when null. */
let registered: readonly unknown[] | null = null
vi.mock(import('../../src/mcp/mcp.ts'), async (original) => ({
  ...(await original()),
  godotCall: vi.fn<(ctx: unknown, batch: readonly Call[]) => Promise<unknown>>((_ctx, batch) => {
    calls.push([...batch])
    const reply = ({ name, arguments: args }: Call) =>
      name === 'extensions_refresh' && registered !== null
        ? { success: true, refreshed: true, commands: registered }
        : { valid: invalid !== args['file_path'], replacement: '1' }
    return Promise.resolve(
      batch
        .filter(({ name }) => !(dropChecks && name === 'script_check'))
        .map((call) => ({
          name: call.name,
          result: { content: [{ text: JSON.stringify(reply(call)) }] },
        })),
    )
  }),
}))

const cleanup: (() => void)[] = []
afterEach(() => {
  calls.length = 0
  invalid = null
  dropChecks = false
  registered = null
  for (const close of cleanup.splice(0).toReversed()) close()
})

const level = `[gd_scene load_steps=3 format=3 uid="uid://level"]

[ext_resource type="PackedScene" uid="uid://gun" path="res://gun.tscn" id="1_gun"]
[ext_resource type="Script" path="res://level.gd" id="2_scr"]

[node name="Level" type="Node3D"]
script = ExtResource("2_scr")

[node name="Gun" parent="." instance=ExtResource("1_gun")]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)

[node name="Barrel" parent="Gun"]
visible = false

[node name="Flash" parent="Gun/Muzzle"]
visible = false

[node name="Sight" type="Node3D" parent="Gun"]

[editable path="Gun"]

[connection signal="fired" from="Gun" to="." method="_on_fired"]
`

const rifle = `[gd_scene format=3 uid="uid://rifle"]

[node name="Rifle" type="Node3D"]

[node name="Barrel" type="MeshInstance3D" parent="."]
`

function project(files: Readonly<Record<string, string>> = {}) {
  return editorProject(
    (close) => {
      cleanup.push(close)
    },
    { 'level.tscn': level, 'gun.tscn': rifle, 'rifle.tscn': rifle, ...files },
  )
}

it('points the node at a new ext_resource and drops the one nothing else names', () => {
  const edit = replaceInstanceText(level, 'Gun', 'res://rifle.tscn', 'uid://rifle')
  expect(edit.previous).toBe('res://gun.tscn')
  expect(edit.paths).toEqual(['Barrel', 'Muzzle/Flash'])
  expect(edit.text).toContain('[gd_scene load_steps=3 format=3 uid="uid://level"]')
  expect(edit.text).not.toContain('res://gun.tscn')
  const line =
    /^\[ext_resource type="PackedScene" uid="uid:\/\/rifle" path="res:\/\/rifle.tscn" id="(\d+_\w+)"\]$/mu.exec(
      edit.text,
    )
  expect(edit.text).toContain(`[node name="Gun" parent="." instance=ExtResource("${line?.[1]}")]`)
  // Everything below the node header is the scene's own, kept as it was.
  expect(edit.text.slice(edit.text.indexOf('transform ='))).toBe(
    level.slice(level.indexOf('transform =')),
  )
})

it("reuses the new scene's ext_resource and keeps an old one another node still names", () => {
  const twice = `${level}\n[node name="Spare" parent="." instance=ExtResource("1_gun")]\n`
  const withRifle = twice.replace(
    '[ext_resource type="Script"',
    '[ext_resource type="PackedScene" path="res://rifle.tscn" id="3_rif"]\n[ext_resource type="Script"',
  )
  const edit = replaceInstanceText(withRifle, './Gun', 'res://rifle.tscn', null)
  expect(edit.text).toContain('[node name="Gun" parent="." instance=ExtResource("3_rif")]')
  expect(edit.text).toContain('path="res://gun.tscn" id="1_gun"]')
  expect(edit.text.match(/res:\/\/rifle\.tscn/gu)).toHaveLength(1)
})

it('refuses a node that is missing, the root, or not an instance', () => {
  expect(() => replaceInstanceText(level, 'Nope', 'res://rifle.tscn', null)).toThrow('no node Nope')
  expect(() => replaceInstanceText(level, '.', 'res://rifle.tscn', null)).toThrow(
    'not an instanced',
  )
  expect(() => replaceInstanceText(level, 'Gun/Sight', 'res://rifle.tscn', null)).toThrow(
    'not an instanced',
  )
})

it('edits the .tscn with no editor open and lists the overrides the new scene lacks', async () => {
  const { root, f } = project()
  const result = await inProcess(
    root,
    'scene replace-instance',
    { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' },
    f.env(),
  )
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({
    route: 'text',
    previous: 'res://gun.tscn',
    instance: 'res://rifle.tscn',
    lost: ['Muzzle/Flash'],
  })
  expect(readFileSync(join(root, 'level.tscn'), 'utf8')).toContain(
    'uid="uid://rifle" path="res://rifle.tscn"',
  )
  expect(calls).toEqual([])
})

it('with the editor open, installs the extension in its own session, then replaces through it', async () => {
  const { root, f } = project()
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'res://rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ route: 'editor' })
  const { extensionInstalled } = result.data as { extensionInstalled: readonly string[] }
  expect(extensionInstalled.toSorted()).toEqual([...helperPaths, extensionPath].toSorted())
  const [, replace, save] = calls.map((batch) => batch.map((call) => call.name))
  // Godot 4.7 can crash parsing a script whose preload isn't written yet: each script follows the
  // scripts it preloads, and the main script, which registers the commands, comes last.
  const [installCalls = []] = calls
  const written = installCalls
    .filter((call) => call.name === 'script_write')
    .map((call) => basename(String(call.arguments['file_path'])))
  expect(written.toSorted()).toEqual(
    [...helperPaths, extensionPath].map((path) => basename(path)).toSorted(),
  )
  expect(written.at(-1)).toBe(basename(extensionPath))
  for (const [index, name] of written.entries()) {
    for (const dependency of preloads(bundled(name))) {
      expect(written).toContain(dependency)
      expect(written.indexOf(dependency)).toBeLessThan(index)
    }
  }
  // The replacement leaves the scene unsaved; the save follows, bound to the replacement it made.
  expect(replace).toContain(replaceTool)
  expect(save).toEqual(['godot_dev_editor_save_scene'])
  expect(calls[1]?.find((call) => call.name === replaceTool)?.arguments).toEqual({
    scene: 'res://level.tscn',
    node_path: 'Gun',
    new_scene: 'res://rifle.tscn',
  })
  expect(readFileSync(join(root, 'level.tscn'), 'utf8')).toBe(level)
})

const shippedVersion = () => /^const VERSION := \d+$/mu.exec(shipped)?.[0] ?? ''

it('with the extension already current, makes only the replacement session', async () => {
  const { root, f } = project()
  mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
  for (const path of [...helperPaths, extensionPath]) {
    const source = readFileSync(join(import.meta.dirname, '../../gd/mcp_extension', basename(path)))
    writeFileSync(join(root, path), stamp(source.toString('utf8')))
  }
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.data).toMatchObject({ route: 'editor', extensionInstalled: [] })
  expect(calls.flat().map((call) => call.name)).toContain(replaceTool)
  expect(calls.flat().map((call) => call.name)).not.toContain('script_write')
})

it.each([
  ['newer', stamp('const VERSION := 999\n'), 'EXTENSION_INCOMPATIBLE'],
  ['edited', `${shippedVersion()}\n# edited\n`, 'EXTENSION_UNRECOGNISED'],
])('refuses the %s copy of the extension it cannot use', async (_state, copy, code) => {
  const { root, f } = project()
  mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
  writeFileSync(join(root, extensionPath), copy)
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe(code)
  expect(calls.flat().map((call) => call.name)).not.toContain(replaceTool)
  expect(readFileSync(join(root, extensionPath), 'utf8')).toBe(copy)
})

const string = { type: 'string' }
const bound = { scene: string, node_path: string, new_scene: string }
const command = (method: string, properties: Readonly<Record<string, unknown>>) => ({
  method,
  input_schema: { type: 'object', properties, required: Object.keys(properties) },
})
const replaceCommand = command('godot_dev_editor.replace_instance', bound)
const saveCommand = command('godot_dev_editor.save_scene', { ...bound, replacement: string })

it.each([
  ['registers both of its calls', [replaceCommand, saveCommand], undefined],
  ['lacks the save', [replaceCommand], 'EXTENSION_INCOMPATIBLE'],
])('with a newer extension that %s, checks it before replacing', async (_case, commands, code) => {
  const { root, f } = project()
  const copy = stamp(shipped.replace(shippedVersion(), 'const VERSION := 999'))
  mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
  writeFileSync(join(root, extensionPath), copy)
  registered = commands
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe(code)
  expect(calls.flat().some(({ name }) => name === replaceTool)).toBe(code === undefined)
  expect(readFileSync(join(root, extensionPath), 'utf8')).toBe(copy)
})

it('names the helper that does not compile, and replaces nothing', async () => {
  const { root, f } = project()
  await humanEditor(f, root)
  const [, second] = helperPaths
  invalid = `res://${second}`
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe('EXTENSION_INVALID')
  expect(result.error?.message).toContain(`${second} doesn't compile`)
  expect(calls.flat().map((call) => call.name)).not.toContain(replaceTool)
})

it('fails as unchecked when the editor returns fewer script checks than scripts', async () => {
  const { root, f } = project()
  await humanEditor(f, root)
  dropChecks = true
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe('EXTENSION_INVALID')
  expect(result.error?.message).toContain('script_check results')
  expect(calls.flat().map((call) => call.name)).not.toContain(replaceTool)
})

it('refuses an uninstanced node before calling the editor, as the text route does', async () => {
  const { root, f } = project()
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun/Sight', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe('NOT_INSTANCE')
  expect(calls).toEqual([])
})

it('refuses an unrecognised copy without a version', async () => {
  const { root, f } = project()
  mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
  writeFileSync(join(root, extensionPath), 'extends MCPToolkitExtension\n')
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe('EXTENSION_UNRECOGNISED')
  expect(calls).toEqual([])
})

it('collects the inner paths that added children, editable marks and connections name', () => {
  const inner = `${level}
[node name="Scope" parent="Gun/Muzzle" instance=ExtResource("1_gun")]

[node name="Lens" parent="Gun/Muzzle/Scope"]
visible = false

[node name="Light" type="OmniLight3D" parent="Gun/Grip"]

[editable path="Gun/Stock"]

[connection signal="ready" from="Gun/Trigger" to="Gun/Muzzle/Scope/Lens" method="hide"]
`
  const { paths } = replaceInstanceText(inner, 'Gun', 'res://rifle.tscn', null)
  expect(paths).toEqual(expect.arrayContaining(['Muzzle', 'Grip', 'Stock', 'Trigger']))
  // What lies under a node the scene added moves with it, so the new scene needn't have it.
  expect(paths.filter((path) => path.startsWith('Muzzle/Scope'))).toEqual([])
})

it('keeps a header without load_steps without one, and refuses a node whose ext_resource is gone', () => {
  const bare = level.replace('load_steps=3 ', '')
  expect(replaceInstanceText(bare, 'Gun', 'res://rifle.tscn', null).text).not.toContain(
    'load_steps',
  )
  const orphan = level.replace(/^\[ext_resource [^\n]*id="1_gun"\]\n/mu, '')
  expect(() => replaceInstanceText(orphan, 'Gun', 'res://rifle.tscn', null)).toThrow('1_gun')
})

it.each([
  ['absolute', (root: string) => join(root, 'rifle.tscn')],
  ['./', () => './rifle.tscn'],
])('takes a %s new scene path as the same res:// path', async (_form, path) => {
  const { root, f } = project()
  const newScene = path(root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.data).toMatchObject({ instance: 'res://rifle.tscn' })
  expect(readFileSync(join(root, 'level.tscn'), 'utf8')).toContain('path="res://rifle.tscn"')
})

it('refuses a new scene that is not a scene, leaving the scene as it was', async () => {
  const { root, f } = project({ 'gun.gd': 'extends Node3D\n' })
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'gun.gd' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.error?.code).toBe('NOT_SCENE')
  expect(readFileSync(join(root, 'level.tscn'), 'utf8')).toBe(level)
})

it('points at an imported scene with no uid, and reports what it loses as unknown', async () => {
  const { root, f } = project({
    'rifle.glb': 'glTF',
    'rifle.glb.import': '[remap]\n\nimporter="scene"\n',
  })
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.glb' }
  const result = await inProcess(root, 'scene replace-instance', input, f.env())
  expect(result.data).toMatchObject({ instance: 'res://rifle.glb', lost: 'unknown' })
  expect(readFileSync(join(root, 'level.tscn'), 'utf8')).toMatch(
    /\[ext_resource type="PackedScene" path="res:\/\/rifle\.glb" id="[^"]+"\]/u,
  )
})
