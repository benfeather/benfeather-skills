import { afterEach, expect, it, vi } from 'vitest'

import {
  commandTree,
  parseArguments,
  runCommandLine,
  type RunOperation,
} from '../../src/core/command.ts'
import { type Operation, operations, z } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined } from '../support/fixtures.ts'
import { probe } from '../support/probe-operation.ts'

await loadOperations()
await import('../../src/extensions/merge/index.ts')

afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * Routes `argv` through the command tree; returns the operation it ran, its arguments and usage.
 * @param argv - The command line's arguments.
 * @returns What it gives.
 */
async function route(argv: readonly string[]) {
  const calls: { op: Operation; name: string; args: readonly string[]; usage: string }[] = []
  const run: RunOperation = async (op, args, usage) => {
    calls.push({ op, name: op.name, args, usage: usage() })
  }
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  await runCommandLine(argv, run, [])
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
  const groups = z
    .record(z.string(), z.looseObject({ meta: z.looseObject({ description: z.string() }) }))
    .parse(tree.subCommands)
  expect(defined(groups['check']).meta.description).toContain('links, names')
})

it('no command prints the usage of the whole program, naming its groups', async () => {
  const { calls, printed } = await route([])
  expect(calls).toEqual([])
  const [, usage] = printed.split('USAGE godot-cli ')
  expect(defined(usage).split('COMMANDS')[0]).toMatch(/\bscene\b/u)
})

it("an operation's flags describe its fields; job start's input flag describes its file", () => {
  const tree = commandTree()
  const job = defined(
    z
      .looseObject({ subCommands: z.record(z.string(), z.unknown()) })
      .parse(z.record(z.string(), z.unknown()).parse(tree.subCommands)['job']),
  )
  const start = z
    .looseObject({
      args: z.record(z.string(), z.looseObject({ description: z.string().optional() })),
    })
    .parse(job.subCommands['start'])
  expect(defined(start.args['input']).description).toContain(
    'whole input, its input field inside it',
  )
  expect(defined(start.args['operation']).description).not.toBe('')
})

it('merge check takes the branch and its evidence as words, and no PR field', async () => {
  const argv = ['merge', 'check', 'twin-268-woods', '.tmp/twin-268', '--into', 'spec', '--smoke']
  const { calls } = await route(argv)
  expect(calls).toMatchObject([{ name: 'merge check', args: argv.slice(2) }])
  expect(parseArguments(defined(calls[0]).op, defined(calls[0]).args)).toEqual({
    branch: 'twin-268-woods',
    evidence: ['.tmp/twin-268'],
    into: 'spec',
    smoke: true,
  })
  const { usage } = defined((await route(['merge', 'check', '--help'])).calls[0])
  expect(usage).not.toMatch(/--(summary|before|after|playtest|door|closes|title)\b/u)
})

it("a positional's usage names its flag, and forward shows as the words after --, not a flag", () => {
  const tree = commandTree()
  const commandArgs = z.looseObject({
    args: z.record(
      z.string(),
      z.looseObject({ type: z.string(), description: z.string().optional() }),
    ),
  })
  const group = (name: string) =>
    defined(
      z
        .looseObject({ subCommands: z.record(z.string(), z.unknown()) })
        .parse(z.record(z.string(), z.unknown()).parse(tree.subCommands)[name]),
    )
  const diff = commandArgs.parse(group('image').subCommands['diff']).args
  expect(defined(diff['a']).description).toContain('--a')
  const start = commandArgs.parse(group('job').subCommands['start']).args
  expect(start['forward']).toBeUndefined()
  expect(defined(start['-- args']).type).toBe('positional')
})

it('a field with neither description nor type is described as JSON, and so is an input field', () => {
  operations.set('probe', probe('probe', { input: z.unknown(), anything: z.unknown() }))
  try {
    const tree = commandTree()
    const { args } = defined(
      z
        .looseObject({
          args: z.record(z.string(), z.looseObject({ description: z.string().optional() })),
        })
        .parse(z.record(z.string(), z.unknown()).parse(tree.subCommands)['probe']),
    )
    expect(defined(args['anything']).description).toBe('JSON')
    expect(defined(args['input']).description).toMatch(/its input field inside it: $/u)
  } finally {
    operations.delete('probe')
  }
})
