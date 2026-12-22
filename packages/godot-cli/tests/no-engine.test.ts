// Help and mistakes are answered without Godot: no command line that runs nothing starts it.
import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterAll, afterEach, expect, it, vi } from 'vitest'

import { main, reportFailure } from '../src/cli.ts'
import { builtInNames } from '../src/registry.ts'
import { fixture } from './support/fixtures.ts'

const home = process.cwd()
const f = fixture({
  'main.tscn': '[gd_scene format=3]\n\n[node name="Main" type="Node3D"]\n',
  '.godot/uid_cache.bin': '',
})
const startNote = join(f.ws.root, 'started')
const godot = join(f.ws.root, 'fake-godot')
writeFileSync(godot, `#!/bin/sh\ntouch '${startNote}'\necho 4.7.2.stable\n`)
chmodSync(godot, 0o755)

afterEach(() => {
  process.chdir(home)
  process.exitCode = 0
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
afterAll(() => {
  f.close()
})

/**
 * Runs a command line in a project whose Godot notes that it started.
 * @param argv - The command line.
 * @returns Its exit code, what it printed, and whether Godot started.
 */
async function answered(argv: readonly string[]) {
  rmSync(startNote, { force: true })
  vi.stubEnv('GODOT', godot)
  const printed: unknown[] = []
  for (const method of ['log', 'error'] as const)
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
      printed.push(...parts)
    })
  process.chdir(f.ws.root)
  try {
    await main(argv)
  } catch (error) {
    reportFailure(error, argv)
  }
  return {
    code: Number(process.exitCode ?? 0),
    printed: printed.join('\n'),
    started: existsSync(startNote),
  }
}

it('a run does start the Godot this suite watches', async () => {
  const argv = ['engine', 'run', '--', '--headless', '--quit']
  expect(await answered(argv)).toMatchObject({ code: 0, started: true })
})

const groups = [...new Set(builtInNames.filter((name) => name.includes(' ')))].map(
  (name) => name.split(' ')[0] ?? '',
)
const helps = [
  [],
  ['help'],
  ['--help'],
  ['help', '--json'],
  ...[...new Set(groups)].map((group) => [group, '--help']),
  ...builtInNames.map((name) => name.split(' ').concat('--help')),
  ...builtInNames.map((name) => name.split(' ').concat('--schema')),
]

it.each(helps.map((argv) => [argv]))('%j prints help and starts no Godot', async (argv) => {
  const { code, printed, started } = await answered(argv)
  expect({ code, started }).toEqual({ code: 0, started: false })
  expect(printed).not.toBe('')
})

const mistakes = [
  ['nope'],
  ['scene', 'nope'],
  // A hook reads its call from stdin and never fails the tool call it wraps, whatever its words.
  ...builtInNames
    .filter((name) => name !== 'hook')
    .map((name) => name.split(' ').concat('--no-such-flag')),
  ['engine', 'run', '--timeout', 'soon', '--', '--headless'],
  ['scene', 'shot'],
  ['scene', 'shot', 'missing.tscn', '--out', '.tmp/shot'],
  ['test', 'missing_test.gd'],
  ['job', 'start', 'nope'],
  ['job', 'start', 'engine run', '--', '--no-such-flag'],
]

it('a word short of its group is told the operations that end in it, though none is loaded', async () => {
  const { printed } = await answered(['shot'])
  expect(printed).toContain('Did you mean: scene shot?')
})

it.each(mistakes.map((argv) => [argv]))('%j is refused and starts no Godot', async (argv) => {
  const { code, printed, started } = await answered(argv)
  expect({ refused: code !== 0, started }).toEqual({ refused: true, started: false })
  expect(printed).not.toBe('')
})
