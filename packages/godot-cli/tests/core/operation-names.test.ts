// A renamed operation's old name still routes to it, saying so, and gives way to a project's
// operation of that name; a call by an alias or an unknown name names the operations ending in the
// same word.
import '../../src/registry.ts'
import type { CommandDef } from 'citty'
import { ToolError } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { commandTree, parseArguments, runCommandLine } from '../../src/core/command.ts'
import { execute, operations, z } from '../../src/core/operations.ts'
import { defineProjectOperation } from '../../src/core/project-operation.ts'
import { defined, fixture } from '../support/fixtures.ts'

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

/** The argument error routing `argv` fails with, as its code and message. */
async function refusal(argv: readonly string[]): Promise<string> {
  const error: unknown = await routed(argv).then(
    () => null,
    (caught: unknown) => caught,
  )
  return error instanceof ToolError ? `${error.code}: ${error.message}` : String(error)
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
  expect(help.meta).toHaveProperty('description')
  expect(String((help.meta as { description: unknown }).description)).toMatch(
    /^Deprecated.*seed sweep/u,
  )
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

it('an argument error under a deprecated alias names the operations whose last word is the same', async () => {
  const f = fixture()
  fixtures.push(f)
  projectOperation('animation sweep')
  const failed = await stderrOf(async () => {
    const { error } = await execute('sweep', {}, f.ws.root)
    expect(`${error?.code}: ${error?.message}`).toMatch(
      /^INVALID_ARGUMENT: .*did you mean: animation sweep\?/iu,
    )
  })
  expect(failed).toContain('deprecated')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await refusal(['sweep', '--nope'])).toMatch(
    /^INVALID_ARGUMENT: .*did you mean: animation sweep\?/iu,
  )
})

it("an argument error under the operation's own name gets no hint", async () => {
  const f = fixture()
  fixtures.push(f)
  projectOperation('animation sweep')
  const { error } = await execute('seed sweep', { first: 'zero' }, f.ws.root)
  expect(error?.code).toBe('INVALID_ARGUMENT')
  expect(error?.message).not.toMatch(/did you mean/iu)
  for (const argv of [
    ['seed', 'sweep', '--nope'],
    ['animation', 'sweep', '--nope'],
  ]) {
    const refused = await refusal(argv)
    expect(refused).toMatch(/^INVALID_ARGUMENT: /u)
    expect(refused).not.toMatch(/did you mean/iu)
  }
})

it('an unknown name names the operations whose last word is the same', async () => {
  const f = fixture()
  fixtures.push(f)
  projectOperation('animation retarget')
  const { error } = await execute('clip retarget', {}, f.ws.root)
  expect(`${error?.code}: ${error?.message}`).toMatch(
    /^UNKNOWN_OPERATION: .*did you mean: animation retarget\?/iu,
  )
  expect(await refusal(['retarget'])).toMatch(
    /^INVALID_ARGUMENT: Unknown command .*did you mean: animation retarget\?/iu,
  )
  // An unknown name no operation shares a last word with gets no hint.
  expect(await refusal(['zorp'])).not.toMatch(/did you mean/iu)
})
