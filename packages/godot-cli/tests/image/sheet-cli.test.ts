// image sheet through its command line: what it prints, and what it writes.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { runOperation } from '../../src/cli.ts'
import { operations } from '../../src/core/operations.ts'
import { sheetFont } from '../../src/image/sheet-font.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture, defined } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const magick = Bun.which('magick') !== null

function shot(path: string, colour: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  Bun.spawnSync(['magick', '-size', '8x8', `xc:${colour}`, path])
}

it('the CLI waits for a failed sheet and ends its output with that failure', async () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(repo.close)
  repo.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none' }))
  const home = process.cwd()
  process.chdir(repo.ws.root)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await runOperation(
      defined(operations.get('image sheet')),
      ['--out', '.tmp/x.png', '/etc/hostname'],
      () => Promise.resolve(''),
      { json: false, quiet: false },
    )
    const text = error.mock.calls.map((call) => call.join(' ')).join('\n')
    expect(process.exitCode).toBe(1)
    expect(text).toContain('PATH_OUTSIDE_WORKSPACE')
    // Read through tail, the last line must not pass for a job that is still running.
    expect(text.split('\n').at(-1)).toMatch(/^job: \S+ failed: PATH_OUTSIDE_WORKSPACE$/u)
  } finally {
    error.mockRestore()
    process.chdir(home)
    process.exitCode = 0
  }
})

const captionFont = await sheetFont({
  env: ownEnv(),
  ws: { root: process.cwd() },
  signal: AbortSignal.timeout(10_000),
})
const canCaption = magick && captionFont !== null

/**
 * Runs image sheet as the CLI does in the fixture's root, and returns what it printed.
 * @param root - The root folder.
 * @param args - The arguments.
 * @returns The text.
 */
async function sheetCli(root: string, args: readonly string[]): Promise<string> {
  const home = process.cwd()
  process.chdir(root)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await runOperation(defined(operations.get('image sheet')), args, () => Promise.resolve(''), {
      json: false,
      quiet: false,
    })
    expect(process.exitCode).toBe(0)
    return log.mock.calls.map((call) => call.join(' ')).join('\n')
  } finally {
    log.mockRestore()
    process.chdir(home)
    process.exitCode = 0
  }
}

it.skipIf(!canCaption)(
  'the CLI writes a PATH=LABEL sheet with each label drawn on its tile, and prints its path',
  async () => {
    const repo = fixture({ 'project.godot': 'config_version=5\n' })
    cleanup.push(repo.close)
    repo.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none' }))
    const root = repo.ws.root
    shot(join(root, '.tmp/a.png'), 'red')
    shot(join(root, '.tmp/b.png'), 'blue')
    const bare = await sheetCli(root, ['--out', '.tmp/bare.png', '.tmp/a.png', '.tmp/b.png'])
    const labelled = await sheetCli(root, [
      '--out',
      '.tmp/labelled.png',
      '.tmp/a.png=Dusk: late',
      '.tmp/b.png=Dawn',
    ])
    expect(bare).toContain('.tmp/bare.png')
    expect(labelled).toContain('.tmp/labelled.png')
    const differs = Bun.spawnSync([
      'magick',
      'compare',
      '-metric',
      'AE',
      join(root, '.tmp/bare.png'),
      join(root, '.tmp/labelled.png'),
      'null:',
    ])
    // compare exits 1 when the images differ: here, by the captions drawn on the labelled one.
    expect(differs.exitCode).toBe(1)
  },
)
