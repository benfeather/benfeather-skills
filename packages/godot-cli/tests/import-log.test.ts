import { expect, it } from 'vitest'

import { describeImportMessages, readImportLog } from '../src/core/import-log.ts'

const colour = String.fromCodePoint(27)

it('an engine error printed many times is one message that counts them and names each file', () => {
  const line = 'SCRIPT ERROR: Compile Error: Failed to compile depended scripts.'
  const { errors } = readImportLog(
    `${line}\n   at: GDScript::reload (res://a.gd:0)\n${line}\n   at: GDScript::reload (res://b.gd:0)\n`,
  )
  expect(errors).toEqual([
    { line, count: 2, files: ['res://a.gd:0', 'res://b.gd:0'], importing: [] },
  ])
})

it('a leak at exit fails the import, and colour codes neither hide an error nor name a model', () => {
  const { errors } = readImportLog(
    `${colour}[90m[  16% ] reimport | a.fbx${colour}[0m\n${colour}[92m[ DONE ] reimport${colour}[0m\nERROR: Failed loading resource: res://b.tres.\nWARNING: ObjectDB instances leaked at exit (run with --verbose for details).\n`,
  )
  expect(errors.map((message) => [message.files, message.importing])).toEqual([
    [['res://b.tres'], []],
    [[], []],
  ])
})

it('a texture a model names that is not an image file still fails the import', () => {
  const { errors, warnings } = readImportLog("ERROR: Can't open file from path 'res://a.gd'.\n")
  expect([errors.length, warnings.length]).toEqual([1, 0])
})

it("a model's dependency error printed outside a model's reimport fails the import", () => {
  const line = 'ERROR: Resource file not found: res:// (expected type: Texture2D)'
  const outside = readImportLog(`${line}\n[  50% ] reimport | b.png\n${line}\n[ DONE ] reimport\n`)
  const inside = readImportLog(`[  50% ] reimport | a.glb\n${line}\n[ DONE ] reimport\n`)
  expect([outside.errors.length, outside.warnings.length]).toEqual([1, 0])
  expect([inside.errors.length, inside.warnings.length]).toEqual([0, 1])
})

it("a model's missing texture warns whether or not Godot names its path", () => {
  const named =
    'ERROR: Resource file not found: res://pack/Textures/wood.png (expected type: Texture2D)'
  const { errors, warnings } = readImportLog(`[  50% ] reimport | crate.fbx\n${named}\n`)
  expect([errors.length, warnings.length]).toEqual([0, 1])
})

it('a description spells out the first messages and counts the rest', () => {
  const lines = Array.from({ length: 50 }, (_, index) => `ERROR: message ${index}.`)
  const text = describeImportMessages(readImportLog(lines.join('\n')).errors)
  const shown = lines.filter((line) => text.includes(line)).length
  expect(text).toContain(lines[0])
  expect(text).not.toContain(lines.at(-1))
  expect(text).toMatch(new RegExp(`; and ${lines.length - shown} more$`, 'u'))
})
