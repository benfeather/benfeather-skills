import '../../src/registry.ts'
import '../../src/extensions/merge/index.ts'
import { afterEach, expect, it, vi } from 'vitest'

import {
  commandTree,
  parseArguments,
  runCommandLine,
  type RunOperation,
} from '../../src/core/command.ts'
import type { Operation } from '../../src/core/operations.ts'
import { defined } from '../support/fixtures.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

/** Routes `argv` through the command tree; returns the operation it ran, its arguments and usage. */
async function route(argv: readonly string[]) {
  const calls: { op: Operation; name: string; args: readonly string[]; usage: string }[] = []
  const run: RunOperation = async (op, args, usage) => {
    calls.push({ op, name: op.name, args, usage: await usage() })
  }
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  await runCommandLine(argv, run)
  return { calls, printed: log.mock.calls.map((call) => call.join(' ')).join('\n') }
}

it('an operation runs with its own arguments and can render its usage', async () => {
  const { calls } = await route(['scenario', 'run', 'smoke', '--plan'])
  expect(calls).toMatchObject([{ name: 'scenario run', args: ['smoke', '--plan'] }])
  expect(defined(calls[0]).usage).toContain('--plan')
})

it('a command that owns a subcommand keeps its file arguments unless one is named', async () => {
  expect((await route(['format', 'notes.md'])).calls).toMatchObject([
    { name: 'format', args: ['notes.md'] },
  ])
  expect((await route(['format', 'comments', 'a.gd'])).calls).toMatchObject([
    { name: 'format comments', args: ['a.gd'] },
  ])
})

it('a group prints its usage, and its help line names its subcommands', async () => {
  const { calls, printed } = await route(['check'])
  expect(calls).toEqual([])
  expect(printed).toContain('links')
  const tree = commandTree()
  const groups = tree.subCommands as Record<string, { meta: { description: string } }>
  expect(defined(groups['check']).meta.description).toContain('links, names')
})

it("an operation's flags describe its fields; job start's input flag describes its file", () => {
  const tree = commandTree()
  const job = defined(
    (tree.subCommands as Record<string, { subCommands: Record<string, unknown> }>)['job'],
  )
  const start = job.subCommands['start'] as { args: Record<string, { description: string }> }
  expect(defined(start.args['input']).description).toContain(
    'whole input, its input field inside it',
  )
  expect(defined(start.args['operation']).description).not.toBe('')
})

it("merge's PR fields reach the operation whole, a value of Markdown starting with a dash too", async () => {
  // The CLI form of #287's landing: an --after list item held an underscore, citty's own parse
  // read the dash as short flags, and the call failed `true is not iterable`.
  const after = '- Gate PASS.\n- GUT `hotel_dressing_plan_test` PASS.'
  const argv = [
    'merge',
    'twin-268-woods',
    '.tmp/twin-268',
    '--closes',
    '268',
    '--after',
    after,
    '--keep=false',
    '--human-check',
  ]
  const { calls } = await route(argv)
  expect(calls).toMatchObject([{ name: 'merge', args: argv.slice(1) }])
  expect(parseArguments(defined(calls[0]).op, defined(calls[0]).args)).toEqual({
    branch: 'twin-268-woods',
    evidence: ['.tmp/twin-268'],
    closes: ['268'],
    after,
    keep: false,
    humanCheck: true,
  })
})

it("merge's help says --closes and --refs take issue numbers", async () => {
  const { usage } = defined((await route(['merge', '--help'])).calls[0])
  expect(usage).toMatch(/--closes.*Issue numbers/u)
  expect(usage).toMatch(/--refs.*Issue numbers/u)
})

it("a positional's usage names its flag, and forward shows as the words after --, not a flag", () => {
  const tree = commandTree()
  type Args = Record<string, { type: string; description: string }>
  const group = (name: string) =>
    defined((tree.subCommands as Record<string, { subCommands: Record<string, unknown> }>)[name])
  const sheet = (group('image').subCommands['sheet'] as { args: Args }).args
  expect(defined(sheet['out']).description).toContain('--out')
  const start = (group('job').subCommands['start'] as { args: Args }).args
  expect(start['forward']).toBeUndefined()
  expect(defined(start['-- args']).type).toBe('positional')
})
