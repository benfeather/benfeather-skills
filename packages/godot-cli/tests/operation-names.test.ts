// A renamed operation's old name still routes to it, saying so, and gives way to a project's
// operation of that name; an argument error names the operations ending in the same word.
import '../src/operations/index.ts'
import type { CommandDef } from 'citty'
import { afterEach, expect, it, vi } from 'vitest'

import { commandTree, parseArguments, runCommandLine } from '../src/core/command.ts'
import { defineProjectOperation, execute, operations, z } from '../src/core/operations.ts'
import { defined, fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
const projectNames: string[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
  for (const name of projectNames.splice(0)) operations.delete(name)
  vi.restoreAllMocks()
})

/** A project's operation called `name`, taking no arguments and returning its name. */
function projectOperation(name: string): void {
  defineProjectOperation({
    name,
    description: 'Project fixture',
    schema: z.object({}).strict(),
    handler: () => name,
  })
  projectNames.push(name)
}

/** The lines `act` prints on stderr. */
async function stderrOf(act: () => Promise<unknown>): Promise<string> {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  await act()
  return error.mock.calls.map((call) => call.join(' ')).join('\n')
}

/** Routes `argv` through the command line, parsing the arguments of the operation it reaches. */
async function routed(argv: readonly string[]): Promise<string[]> {
  const ran: string[] = []
  await runCommandLine(argv, async (op, args) => {
    parseArguments(op, args)
    ran.push(op.name)
    await Promise.resolve()
  })
  return ran
}

it('the old name sweep runs seed sweep, saying it is deprecated, and is left out of the list', async () => {
  const f = fixture()
  fixtures.push(f)
  let result
  const stderr = await stderrOf(async () => {
    result = await execute('sweep', { first: 0, count: 2 }, f.ws.root)
  })
  expect(result).toMatchObject({
    operation: 'seed sweep',
    error: { code: 'FEATURE_NOT_CONFIGURED' },
  })
  expect(stderr).toMatch(/deprecated.*seed sweep/u)
  let ran: string[] = []
  expect(
    await stderrOf(async () => {
      ran = await routed(['sweep', '0', '2'])
    }),
  ).toMatch(/deprecated.*seed sweep/u)
  expect(ran).toEqual(['seed sweep'])
  expect(operations.has('sweep')).toBe(false)
  const help = defined((commandTree().subCommands as Record<string, CommandDef>)['sweep'])
  expect(help.meta).toMatchObject({
    description: expect.stringMatching(/^Deprecated.*seed sweep/u),
  })
})

it("a project's own sweep wins over the alias, without a notice", async () => {
  const f = fixture()
  fixtures.push(f)
  projectOperation('sweep')
  let result
  const stderr = await stderrOf(async () => {
    result = await execute('sweep', {}, f.ws.root)
  })
  expect(result).toMatchObject({ operation: 'sweep', data: 'sweep' })
  expect(stderr).not.toContain('deprecated')
  expect(await routed(['sweep'])).toEqual(['sweep'])
})

it('an argument error names the operations whose last word is the same', async () => {
  const f = fixture()
  fixtures.push(f)
  projectOperation('animation sweep')
  const failed = await stderrOf(async () => {
    const result = await execute('sweep', {}, f.ws.root)
    expect(result.error).toMatchObject({
      code: 'INVALID_ARGUMENT',
      message: expect.stringMatching(/did you mean: animation sweep\?/iu),
    })
  })
  expect(failed).toContain('deprecated')
  await expect(routed(['seed', 'sweep', '--nope'])).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    message: expect.stringMatching(/did you mean: animation sweep\?/iu),
  })
  await expect(routed(['animation', 'sweep', '--nope'])).rejects.toMatchObject({
    message: expect.stringMatching(/did you mean: seed sweep\?/iu),
  })
  // An operation no other name shares a last word with gets no hint.
  await expect(routed(['scenario', 'affected', '--nope'])).rejects.toMatchObject({
    message: expect.not.stringMatching(/did you mean/iu),
  })
})
