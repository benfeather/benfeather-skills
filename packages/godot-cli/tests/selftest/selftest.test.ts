import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { engineVersion } from '../../src/selftest/fixture.ts'
import { selftest } from '../../src/selftest/selftest.ts'
import { fixtureNote, setUp, tearDown } from '../../src/selftest/setup.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { defined, restoreEnv, scratch } from '../support/fixtures.ts'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
function folder(): string {
  mkdirSync(scratch, { recursive: true })
  const made = mkdtempSync(join(scratch, 'selftest-'))
  folders.push(made)
  return made
}
/** An addons/gut folder, as far as the selftest looks into one. */
function gutFolder(): string {
  const gut = folder()
  writeFileSync(join(gut, 'gut_cmdln.gd'), 'extends SceneTree\n')
  return gut
}

it('prints its usage for --help and runs nothing', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  expect(selftest(['--help'], false)).toBe(0)
  expect(log.mock.calls.join('\n')).toContain('--keep DIR')
  log.mockRestore()
})

describe('setUp', () => {
  it('builds in a new temporary folder, removed afterwards, without GUT by default', () => {
    const setup = setUp([], {})
    expect(readdirSync(setup.root)).toEqual([])
    expect(setup).toMatchObject({ kept: false, gut: null })
    tearDown(setup)
    expect(existsSync(setup.root)).toBe(false)
  })

  it('builds in the --keep folder, made when missing, and keeps it', () => {
    const root = join(folder(), 'kept')
    const setup = setUp(['--keep', root], {})
    expect(setup).toMatchObject({ root, kept: true })
    tearDown(setup)
    expect(existsSync(root)).toBe(true)
  })

  it('refuses a --keep folder holding anything', () => {
    const root = folder()
    writeFileSync(join(root, 'notes.md'), '# Mine\n')
    expect(() => setUp(['--keep', root], {})).toThrow(/not empty/u)
  })

  it('takes GUT from --gut before $GODOT_CLI_GUT', () => {
    const given = gutFolder()
    const setup = setUp(['--gut', given], { GODOT_CLI_GUT: gutFolder() })
    tearDown(setup)
    expect(setup.gut).toBe(given)
  })

  it('takes GUT from $GODOT_CLI_GUT, and treats an empty one as unset', () => {
    const gut = gutFolder()
    const set = setUp([], { GODOT_CLI_GUT: gut })
    const empty = setUp([], { GODOT_CLI_GUT: '' })
    for (const setup of [set, empty]) tearDown(setup)
    expect([set.gut, empty.gut]).toEqual([gut, null])
  })

  it('refuses a GUT folder without GUT in it', () => {
    expect(() => setUp(['--gut', folder()], {})).toThrow(/gut_cmdln\.gd/u)
  })
})

describe('tearDown', () => {
  /** The pool folder godot-cli's own runs in `root`, a git checkout, take slots of, made. */
  function poolOf(root: string): string {
    Bun.spawnSync(['git', 'init', '--quiet', root])
    const { directory } = godotPool(workspace(root))
    mkdirSync(join(directory, 'holders'), { recursive: true })
    return directory
  }

  it.each<[string, () => string[]]>([
    ['a temporary fixture', () => []],
    ['a --keep fixture', () => ['--keep', join(folder(), 'kept')]],
  ])("removes %s's pool folder, once its runs have ended, and no other", (_, args) => {
    const setup = setUp(args(), {})
    const fixture = poolOf(setup.root)
    const other = poolOf(folder())
    tearDown(setup)
    expect(existsSync(fixture)).toBe(false)
    expect(existsSync(other)).toBe(true)
  })
})

describe('fixtureNote', () => {
  const setup = { root: '/tmp/fixture', kept: false, gut: null }

  it("names the fixture's folder, whether it is gone and Godot's version", () => {
    const note = fixtureNote(setup, '4.7')
    expect(note).toContain('/tmp/fixture (removed)')
    expect(note).toContain('4.7')
    expect(note).not.toContain('GUT')
  })

  it('says when the fixture is kept and ran GUT', () => {
    const note = fixtureNote({ ...setup, kept: true, gut: '/gut' }, '4.7')
    expect(note).not.toContain('removed')
    expect(note).toContain('GUT')
  })
})

describe('engineVersion', () => {
  const godot = process.env['GODOT']
  afterEach(() => {
    restoreEnv('GODOT', godot)
  })

  it("reads $GODOT's major and minor version", () => {
    process.env['GODOT'] = fakeEngine(folder())
    expect(engineVersion()).toBe('4.7')
  })

  it('falls back to 4.0 when the engine prints no version', () => {
    process.env['GODOT'] = defined(Bun.which('true'), 'true')
    expect(engineVersion()).toBe('4.0')
  })
})
