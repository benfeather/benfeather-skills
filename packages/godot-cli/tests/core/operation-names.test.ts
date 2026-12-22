// A call by an unknown name names the operations ending in the same word; a call by an operation's
// own name with bad arguments gets no such hint.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { parseArguments, runCommandLine } from '../../src/core/command.ts'
import { withNameHint } from '../../src/core/operation-names.ts'
import { execute, operations, z } from '../../src/core/operations.ts'
import { defineProjectOperation } from '../../src/core/project-operation.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture } from '../support/fixtures.ts'

await loadOperations()

const fixtures: ReturnType<typeof fixture>[] = []
const projectNames: string[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
  for (const name of projectNames.splice(0)) operations.delete(name)
})

/**
 * A project's operation called `name`, taking no arguments and returning its name.
 * @param name - The name.
 */
function projectOperation(name: string): void {
  defineProjectOperation({
    name,
    description: 'Project fixture',
    schema: z.object({}).strict(),
    handler: () => name,
  })
  projectNames.push(name)
}

/**
 * Routes `argv` through the command line, parsing the arguments of the operation it reaches.
 * @param argv - The command line's arguments.
 * @returns The texts.
 */
async function routed(argv: readonly string[]): Promise<string[]> {
  const ran: string[] = []
  await runCommandLine(
    argv,
    async (op, args) => {
      parseArguments(op, args)
      ran.push(op.name)
      await Promise.resolve()
    },
    [],
  )
  return ran
}

/**
 * The argument error routing `argv` fails with, as its code and message.
 * @param argv - The command line's arguments.
 * @returns The argument error routing `argv` fails with, as its code and message.
 */
async function refusal(argv: readonly string[]): Promise<string> {
  const error: unknown = await routed(argv).then(
    () => null,
    (caught: unknown) => caught,
  )
  return error instanceof ToolError ? `${error.code}: ${error.message}` : String(error)
}

it('the old name sweep is no operation: it fails unknown, naming seed sweep', async () => {
  const f = fixture()
  fixtures.push(f)
  const { error } = await execute('sweep', { first: 0, count: 2 }, f.ws.root)
  expect(`${error?.code}: ${error?.message}`).toMatch(
    /^UNKNOWN_OPERATION: .*did you mean: seed sweep\?/iu,
  )
  expect(await refusal(['sweep', '0', '2'])).toMatch(
    /^INVALID_ARGUMENT: Unknown command sweep\..*did you mean: seed sweep\?/iu,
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
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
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

it('only an argument or unknown-operation error gets a hint; any other passes through as it is', () => {
  const names = ['seed sweep', 'animation sweep']
  const failed = new ToolError('ENGINE_ERROR', 'The run failed.')
  const thrown = new TypeError('broken')
  expect(withNameHint(failed, 'sweep', names)).toBe(failed)
  expect(withNameHint(thrown, 'sweep', names)).toBe(thrown)
})

it('a second operation of the same name is refused as a duplicate', () => {
  projectOperation('fixture twice')
  expect(() => {
    projectOperation('fixture twice')
  }).toThrow(/Duplicate operation fixture twice/u)
})
