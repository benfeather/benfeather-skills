// The cases of master's shell-tool tests (tests/tools/{check_library,sort_json,
// rewrap_comments}_test.sh), one test each, against the checks that replaced them.
import '../src/operations/index.ts'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import { execute } from '../src/core/operations.ts'
import { selectFiles } from '../src/operations/checks.ts'
import { jsonSort } from '../src/operations/format.ts'
import { checkLibrary } from '../src/operations/names.ts'
import { rewrapComments } from '../src/operations/rewrap.ts'
import { useFixtures } from './fixtures.ts'

const setup = useFixtures()
const lines = (...text: readonly string[]) => `${text.join('\n')}\n`

test('a script that preloads from the library fails at its line', () => {
  const f = setup({
    'entities/gun.gd': lines(
      'extends Node',
      'const S := preload("res://assets/library/audio/a.ogg")',
    ),
  })
  expect(checkLibrary(f.ws)).toEqual([
    'entities/gun.gd:2: const S := preload("res://assets/library/audio/a.ogg")',
  ])
})
test('scenes, resources, import files, project settings and credits fail too', () => {
  const f = setup({
    'levels/a.tscn': '[ext_resource path="res://assets/library/models/k/a.glb" id="1"]\n',
    'levels/b.tres': '[ext_resource path="res://assets/library/models/k/b.glb" id="1"]\n',
    'levels/c.glb.import': 'source_file="res://assets/library/models/k/c.glb"\n',
    'project.godot': 'config/icon="res://assets/library/icon.svg"\n',
    'assets/credits/credits.json': '{"files": ["res://assets/library/audio/kenney_x/"]}\n',
  })
  expect(checkLibrary(f.ws).map((p) => p.split(':')[0])).toEqual([
    'assets/credits/credits.json',
    'levels/a.tscn',
    'levels/b.tres',
    'levels/c.glb.import',
    'project.godot',
  ])
})
test('a new file git does not track yet fails', () => {
  const f = setup()
  f.write('entities/new.gd', 'const S := preload("res://assets/library/a.ogg")\n')
  expect(checkLibrary(f.ws)).toEqual([
    'entities/new.gd:1: const S := preload("res://assets/library/a.ogg")',
  ])
})
test('the library itself, prose, tools, export filters and ignored files pass', () => {
  const f = setup({
    'assets/library/audio/kenney_x/a.ogg.import':
      'source_file="res://assets/library/audio/kenney_x/a.ogg"\n',
    'AGENTS.md': 'The gate fails on any res://assets/library reference.\n',
    'tools/note.sh': '# res://assets/library/x\n',
    'export_presets.cfg': 'exclude_filter="assets/library/*"\n',
    'entities/gun.gd': 'const S := preload("res://entities/audio/a.ogg")\n',
  })
  f.write('.tmp/scratch.gd', 'res://assets/library/x\n')
  expect(checkLibrary(f.ws)).toEqual([])
})
test('the operation names the fix', async () => {
  const f = setup({ 'a.gd': 'const S := preload("res://assets/library/a.ogg")\n' })
  const result = await execute('check library', {}, f.ws.root)
  expect(result.error?.code).toBe('LIBRARY_DEPENDENCY')
  expect(result.error?.message).toContain('Copy each file out of the asset library')
})

function repo() {
  const f = setup({
    'assets/credits/credits.json': '{"b": 1, "a": {"d": 2, "c": 3}}\n',
    'package.json': '{"b": 1, "a": 2}\n',
    'addons/kit/kit.json': '{"b": 1, "a": 2}\n',
  })
  const keys = (path: string) =>
    Object.keys(JSON.parse(readFileSync(join(f.ws.root, path), 'utf8')) as object).join(' ')
  return { f, keys }
}
test('a given file is sorted, relative to the root or absolute, and the others are left alone', () => {
  const { f, keys } = repo()
  expect(
    jsonSort(f.ws, selectFiles(f.ws, { files: ['assets/credits/credits.json'] }), false),
  ).toEqual([])
  expect(keys('assets/credits/credits.json')).toBe('a b')
  expect(keys('package.json')).toBe('b a')
  f.write('assets/credits/credits.json', '{"b": 1, "a": 2}\n')
  const absolute = join(f.ws.root, 'assets/credits/credits.json')
  expect(jsonSort(f.ws, selectFiles(f.ws, { files: [absolute] }), false)).toEqual([])
  expect(keys('assets/credits/credits.json')).toBe('a b')
})
test('a given new file is sorted', () => {
  const { f, keys } = repo()
  f.write('assets/credits/new.json', '{"z": 1, "y": 2}\n')
  jsonSort(f.ws, selectFiles(f.ws, { files: ['assets/credits/new.json'] }), false)
  expect(keys('assets/credits/new.json')).toBe('y z')
})
test('a check names a given file out of order and changes nothing', () => {
  const { f, keys } = repo()
  expect(jsonSort(f.ws, ['assets/credits/credits.json'], true)).toEqual([
    'assets/credits/credits.json: keys out of order',
  ])
  expect(keys('assets/credits/credits.json')).toBe('b a')
})
test('a given file that is not there, or outside the checkout, fails', () => {
  const { f } = repo()
  expect(() => selectFiles(f.ws, { files: ['assets/credits.json'] })).toThrow(
    'No file assets/credits.json',
  )
  expect(() => selectFiles(f.ws, { files: ['/elsewhere/x.json'] })).toThrow('outside this checkout')
})
test('given files it does not take are refused, and left alone', () => {
  const { f, keys } = repo()
  expect(() => selectFiles(f.ws, { files: ['addons/kit/kit.json'] })).toThrow(
    'None of the given files',
  )
  expect(jsonSort(f.ws, selectFiles(f.ws, { files: ['package.json'] }), false)).toEqual([])
  expect(keys('package.json')).toBe('b a')
})
test('with no file given, every first-party file is sorted and add-ons are left alone', () => {
  const { f, keys } = repo()
  jsonSort(f.ws, selectFiles(f.ws, {}), false)
  expect(keys('assets/credits/credits.json')).toBe('a b')
  expect(keys('addons/kit/kit.json')).toBe('b a')
  expect(keys('package.json')).toBe('b a')
})

const long =
  '## A paragraph long enough that the helper has to rewrap it, as it runs on past the 100-column limit.'
const wrapped =
  '## A paragraph long enough that the helper has to rewrap it, as it runs on past the 100-column\n## limit.'
test('a long paragraph wraps at 100 columns', () => {
  expect(rewrapComments(long)).toBe(wrapped)
})
test("a scenario header's two_copies.sh lines stay lines of their own after a paragraph", () => {
  const directives =
    '## two_copies.sh: TWO_COPIES_EARLY=1\n## two_copies.sh: TWO_COPIES_LATE=Scenario: the host is ready'
  expect(rewrapComments(`${long}\n${directives}`)).toBe(`${wrapped}\n${directives}`)
})
test('the operation rewraps the given scripts in place', async () => {
  const f = setup()
  mkdirSync(join(f.ws.root, 'game'), { recursive: true })
  writeFileSync(join(f.ws.root, 'game/a.gd'), `${long}\n`)
  const result = await execute('format comments', { files: ['game/a.gd'] }, f.ws.root)
  expect(result.ok).toBe(true)
  expect(readFileSync(join(f.ws.root, 'game/a.gd'), 'utf8')).toBe(`${wrapped}\n`)
})
