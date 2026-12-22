// How format sizes gdscript-formatter's width to gdlint's limit, and how it reads the formatter's
// failures, through stand-in formatters that log each call.
import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

const constructor = 'extends Node\n\n\nfunc _init() -> void:\n\tpass\n'

/**
 * A checkout whose formatter is `body` as bin/<name>, logging each call to calls.log, with `args`.
 * @param body - The body.
 * @param args - The arguments.
 * @param name - The name.
 * @returns A checkout whose formatter is `body` as bin/<name>, logging each call to calls.log, with
 *   `args`.
 */
function withFormatter(body: string, args: readonly string[] = [], name = 'gdscript-formatter') {
  const f = setup({
    'game/a.gd': constructor,
    'game/b.gd': 'extends Node\n',
    gdlintrc: 'max-line-length: 100\n',
    [`bin/${name}`]: `#!/bin/sh\necho "$*" >> "\${0%/*}/../calls.log"\n${body}\n`,
    'bin/gdlint': '#!/bin/sh\nexit 0\n',
  })
  chmodSync(join(f.ws.root, 'bin', name), 0o755)
  chmodSync(join(f.ws.root, 'bin/gdlint'), 0o755)
  f.write(
    'godot-cli.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      format: {
        gdscript: [join(f.ws.root, 'bin', name), ...args],
        lint: [join(f.ws.root, 'bin/gdlint')],
      },
    }),
  )
  const calls = () => readFileSync(join(f.ws.root, 'calls.log'), 'utf8').trim().split('\n')
  return { f, calls }
}

it('a constructor whose preview fails is formatted at the full width with the rest', async () => {
  const { f, calls } = withFormatter('case "$*" in *--stdout*) exit 1 ;; esac\nexit 0')
  const result = await execute('format', { files: ['game/a.gd'] }, f.ws.root)
  expect(result.error).toBeNull()
  expect(calls()).toContain('--max-line-length 99 game/a.gd')
})

it.each([[['--max-line-length=50']], [['--max-line-length', '50']]])(
  'a width the command gives (%j) below the narrow one formats everything at it',
  async (args) => {
    const { f, calls } = withFormatter('exit 0', args)
    const result = await execute('format', { files: ['game/a.gd'] }, f.ws.root)
    expect(result.error).toBeNull()
    expect(calls()).not.toContainEqual(expect.stringContaining('--stdout'))
    expect(calls()[0]).toMatch(/--max-line-length 50 game\/a\.gd$/u)
  },
)

it("format --check fails with the formatter's own failure", async () => {
  const { f } = withFormatter('[ "$1" = --check ] && exit 3\nexit 0', [], 'fmt')
  const result = await execute('format', { files: ['game/a.gd'], check: true }, f.ws.root)
  expect(result.error).toMatchObject({
    code: 'PROCESS_FAILED',
    message: expect.stringContaining('exited 3'),
  })
})

it("format fails with the formatter's own failure to format", async () => {
  const { f } = withFormatter('[ "$1" = --check ] || exit 2\nexit 0', [], 'fmt')
  const result = await execute('format', { files: ['game/a.gd'] }, f.ws.root)
  expect(result.error).toMatchObject({
    code: 'PROCESS_FAILED',
    message: expect.stringContaining('exited 2'),
  })
})

it('a formatter whose check fails only on the whole batch names every file as unsettled', async () => {
  const body =
    'if [ "$1" = --check ]; then [ "$#" -le 2 ]; exit; fi\nfor file; do echo "# again" >> "$file"; done'
  const { f } = withFormatter(body, [], 'fmt')
  const result = await execute('format', { files: ['game/a.gd', 'game/b.gd'] }, f.ws.root)
  expect(result.error?.code).toBe('FORMAT_UNSETTLED')
  expect(result.error?.details).toEqual({ files: ['game/a.gd', 'game/b.gd'] })
})
