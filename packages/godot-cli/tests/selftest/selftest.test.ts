import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { selftest, type SelftestMachine } from '../../src/selftest/selftest.ts'
import { fixtureNote, setUp, tearDown } from '../../src/selftest/setup.ts'
import type { Run } from '../../src/selftest/tally.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { useFolders } from '../support/temp-folders.ts'

const folder = useFolders('selftest-')
/**
 * An addons/gut folder, as far as the selftest looks into one.
 * @returns An addons/gut folder, as far as the selftest looks into one.
 */
function gutFolder(): string {
  const gut = folder()
  writeFileSync(join(gut, 'gut_cmdln.gd'), 'extends SceneTree\n')
  return gut
}

/**
 * A godot-cli that fails every command it is given, as one whose engine is missing would.
 * @returns A godot-cli that fails every command it is given, as one whose engine is missing would.
 */
const failing: Run = () => ({
  stdout: `${JSON.stringify({
    version: 1,
    ok: false,
    operation: null,
    jobId: null,
    data: null,
    error: { code: 'STAND_IN', message: 'not run', details: null, retryable: false },
  })}\n`,
  stderr: '',
})

/**
 * The machine the selftest runs on: a stand-in Godot and the given godot-cli.
 * @param run - The run.
 * @param gpu - Whether it uses the GPU.
 * @returns The machine the selftest runs on.
 */
function machine(run: Run, gpu: boolean): SelftestMachine {
  return { env: { GODOT: fakeEngine(folder()) }, run, gpu }
}

/**
 * The selftest's printed report, as it ran with `args` on `on`, and its exit status.
 * @param args - The arguments.
 * @param json - Whether json.
 * @param on - The machine it runs on.
 * @returns The selftest's printed report, as it ran with `args` on `on`, and its exit status.
 */
function report(args: readonly string[], json: boolean, on: SelftestMachine) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const status = selftest(args, json, on)
  const printed = log.mock.calls.join('\n')
  log.mockRestore()
  return { status, printed }
}

it('prints its usage for --help and runs nothing', () => {
  const { status, printed } = report(['--help'], false, machine(failing, false))
  expect(status).toBe(0)
  expect(printed).toContain('--keep DIR')
})

it("runs each check through godot-cli in the fixture it builds, failing each command's failure", () => {
  const roots = new Set<string>()
  const run: Run = (root, args) => {
    roots.add(root)
    return failing(root, args)
  }
  const kept = join(folder(), 'kept')
  const { status, printed } = report(
    ['--keep', kept, '--gut', gutFolder()],
    true,
    machine(run, true),
  )
  expect(status).toBe(1)
  expect(roots).toEqual(new Set([kept]))
  expect(existsSync(join(kept, 'project.godot'))).toBe(true)
  expect(JSON.parse(printed)).toMatchObject({
    ok: false,
    skipped: 0,
    checks: expect.arrayContaining([
      expect.stringMatching(/^FAIL test fails a failing GUT test: /u),
      expect.stringMatching(/^FAIL scene shot draws on the GPU: /u),
      'PASS no command leaves files outside .godot/ and .tmp/',
    ]),
  })
})

it('skips the GUT and GPU checks without them, and reports the files a command left', () => {
  const run: Run = (root, args) => {
    appendFileSync(join(root, 'stray.txt'), 'left behind\n')
    return failing(root, args)
  }
  const { status, printed } = report([], false, machine(run, false))
  expect(status).toBe(1)
  expect(printed).toMatch(/^FAIL selftest: /u)
  expect(printed).toContain('SKIP test (GUT)')
  expect(printed).toContain('SKIP scene shot on the GPU')
  expect(printed).toMatch(/^FAIL no command leaves files outside .*stray\.txt/mu)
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
  /**
   * The pool folder godot-cli's own runs in `root`, a git checkout, take slots of, made.
   * @param root - The root folder.
   * @returns The pool folder godot-cli's own runs in `root`, a git checkout, take slots of, made.
   */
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
