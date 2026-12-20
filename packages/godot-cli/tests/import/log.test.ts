import { expect, it } from 'vitest'

import { describeImportMessages, readImportLog } from '../../src/import/log.ts'

/**
 * An import's log, read for a project that knows of no engine errors.
 *
 * @param output - Godot's output.
 * @returns What it logged.
 */
const readLog = (output: string) => readImportLog(output, [])

const colour = String.fromCodePoint(27)

it('an engine error printed many times is one message that counts them and names each file', () => {
  const line = 'SCRIPT ERROR: Compile Error: Failed to compile depended scripts.'
  const { errors } = readLog(
    `${line}\n   at: GDScript::reload (res://a.gd:0)\n${line}\n   at: GDScript::reload (res://b.gd:0)\n`,
  )
  expect(errors).toEqual([
    { line, count: 2, files: ['res://a.gd:0', 'res://b.gd:0'], importing: [] },
  ])
})

it('a leak at exit fails the import, and colour codes neither hide an error nor name a model', () => {
  const { errors } = readLog(
    `${colour}[90m[  16% ] reimport | a.fbx${colour}[0m\n${colour}[92m[ DONE ] reimport${colour}[0m\nERROR: Failed loading resource: res://b.tres.\nWARNING: ObjectDB instances leaked at exit (run with --verbose for details).\n`,
  )
  expect(errors.map((message) => [message.files, message.importing])).toEqual([
    [['res://b.tres'], []],
    [[], []],
  ])
})

it('a texture a model names that is not an image file still fails the import', () => {
  const { errors, warnings } = readLog("ERROR: Can't open file from path 'res://a.gd'.\n")
  expect([errors.length, warnings.length]).toEqual([1, 0])
})

it("a model's dependency error printed outside a model's reimport fails the import", () => {
  const line = 'ERROR: Resource file not found: res:// (expected type: Texture2D)'
  const outside = readLog(`${line}\n[  50% ] reimport | b.png\n${line}\n[ DONE ] reimport\n`)
  const inside = readLog(`[  50% ] reimport | a.glb\n${line}\n[ DONE ] reimport\n`)
  expect([outside.errors.length, outside.warnings.length]).toEqual([1, 0])
  expect([inside.errors.length, inside.warnings.length]).toEqual([0, 1])
})

it("a model's missing texture warns whether or not Godot names its path", () => {
  const named =
    'ERROR: Resource file not found: res://pack/Textures/wood.png (expected type: Texture2D)'
  const { errors, warnings } = readLog(`[  50% ] reimport | crate.fbx\n${named}\n`)
  expect([errors.length, warnings.length]).toEqual([0, 1])
})

it('warns for both errors when FBX skips the extensionless texture from issue #195', () => {
  const lines = `[  83% ] reimport | skm_r08.fbx
ERROR: Resource file not found: res:// (expected type: Texture2D)
ERROR: Can't open file from path 'res://entities/items/weapons/carry_on/art/textures/packed/Image'.
WARNING: FBX: Image index '0' couldn't be loaded from path: res://entities/items/weapons/carry_on/art/textures/packed/Image because there was no data to load. Skipping it.`
  const { errors, warnings } = readLog(lines)
  expect(errors).toEqual([])
  expect(warnings.map((message) => message.line)).toEqual(lines.split('\n').slice(1, 3))
})

it.each([
  ['[ DONE ] reimport', 'Image'],
  ['[  90% ] reimport | unrelated.fbx', 'Other'],
])('an unrelated extensionless open failure still fails after %s', (progress, image) => {
  const missing = "ERROR: Can't open file from path 'res://textures/Image'."
  const log = `[  83% ] reimport | model.fbx
${progress}
${missing}
WARNING: FBX: Image index '0' couldn't be loaded from path: res://textures/${image} because there was no data to load. Skipping it.`
  const { errors, warnings } = readLog(log)
  expect(errors.map((message) => message.line)).toEqual([missing])
  expect(warnings).toEqual([])
})

it('warns when glTF skips the same extensionless image after an engine location line', () => {
  const missing = "ERROR: Can't open file from path 'res://textures/Packed Image'."
  const log = `[  83% ] reimport | model.glb
${missing}
   at: get_file_as_bytes (core/io/file_access.cpp:907)
WARNING: glTF: Image index '0' couldn't be loaded as a buffer of MIME type 'image/' from URI: res://textures/Packed Image because there was no data to load. Skipping it.`
  const { errors, warnings } = readLog(log)
  expect(errors).toEqual([])
  expect(warnings.map((message) => message.line)).toEqual([missing])
})

it('a description spells out the first messages and counts the rest', () => {
  const lines = Array.from({ length: 50 }, (_, index) => `ERROR: message ${index}.`)
  const text = describeImportMessages(readLog(lines.join('\n')).errors)
  const shown = lines.filter((line) => text.includes(line)).length
  expect(text).toContain(lines[0])
  expect(text).not.toContain(lines.at(-1))
  expect(text).toMatch(new RegExp(`; and ${lines.length - shown} more$`, 'u'))
})
