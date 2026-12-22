// Help and mistakes are answered without Blender, which takes seconds to start.
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { checkNames } from '../src/checks.ts'
import { main } from '../src/cli.ts'
import { fakeBlender, session } from './fake.ts'

/**
 * Runs a command line with a Blender that notes each time it starts.
 * @param argv - The command line.
 * @returns Its exit code, what it printed, and whether Blender started.
 */
async function answered(argv: readonly string[]) {
  const blender = fakeBlender()
  const started = join(dirname(blender), 'started')
  writeFileSync(blender, `#!/bin/sh\ntouch '${started}'\n`)
  chmodSync(blender, 0o755)
  let printed = ''
  const write = (text: string | Uint8Array) => {
    printed += String(text)
    return true
  }
  const streams = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, 'write').mockImplementation(write),
  )
  try {
    const code = await main(argv, session(blender))
    return { code, printed, started: existsSync(started) }
  } finally {
    for (const stream of streams) stream.mockRestore()
  }
}

it('a run does start the Blender this suite watches', async () => {
  expect(await answered(['run', 'make.py'])).toMatchObject({ started: true })
})

const helps = [
  [],
  ['--help'],
  ['help'],
  ...checkNames().flatMap((name) => [
    [name, '--help'],
    [name, 'model.glb', '-h'],
    ['job', 'start', name, '--help'],
  ]),
]

it.each(helps.map((argv) => [argv]))('%j prints help and starts no Blender', async (argv) => {
  const { code, printed, started } = await answered(argv)
  expect({ code, started }).toEqual({ code: 0, started: false })
  expect(printed).toMatch(/^usage: blender-cli/u)
})

const mistakes = [
  ['bake'],
  ['--timeout', 'soon', 'doctor'],
  ['run'],
  ['run', '--nope', 'make.py'],
  ['run', 'missing.py'],
  ['run', '--blend', 'missing.blend', 'make.py'],
  ['doctor', 'extra'],
  ['gui', '--port', 'none'],
  ['gui', 'stop', 'extra'],
  ['job'],
  ['job', 'start'],
  ['job', 'start', 'doctor'],
  ['job', 'start', 'run', 'missing.py'],
  ['job', 'wait'],
  ['job', 'cancel'],
  ...checkNames().flatMap((name) => [
    [name, '--nope'],
    [name, 'missing.glb', 'extra', 'more'],
    ['job', 'start', name, '--nope'],
  ]),
  ['audit', 'missing.glb'],
  ['sheet', 'missing.glb', 'out.png'],
]

it.each(mistakes.map((argv) => [argv]))('%j is refused and starts no Blender', async (argv) => {
  const { code, printed, started } = await answered(argv)
  expect({ code, started }).toEqual({ code: 1, started: false })
  expect(printed).toContain('INVALID_ARGUMENT')
})
