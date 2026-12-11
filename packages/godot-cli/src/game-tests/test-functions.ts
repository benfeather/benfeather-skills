// The test files a play runs: those picked, each inside the checkout, and with test --test only
// those having a test function, declared or inherited, whose name contains it.

import { basename } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import { requireVerdict } from '../verdict/verdict.ts'
import { scriptFunctions } from './script-functions.ts'

/** A test file by its path under the checkout, with the test functions GUT finds in it. */
type TestFunctions = Readonly<{ test: string; functions: readonly string[] }>

/** The test files a function's name picks, and the note saying how they were picked. */
type FunctionPick = Readonly<{ tests: readonly string[]; note: string }>

/** How many test functions a refusal names before it counts the rest. */
const MAX_NAMED = 40

/**
 * Each test function as `<file>.<function>`, the first MAX_NAMED of them and a count of the rest.
 * @param files - The files.
 * @returns Each test function as `<file>.<function>`, the first MAX_NAMED of them and a count of
 *   the rest.
 */
function namedFunctions(files: readonly TestFunctions[]): string {
  const all = files.flatMap(({ test, functions }) =>
    functions.map((name) => `${basename(test, '.gd')}.${name}`),
  )
  if (all.length === 0) return 'none'
  const more = all.length > MAX_NAMED ? `, … ${all.length - MAX_NAMED} more` : ''
  return `${all.slice(0, MAX_NAMED).join(', ')}${more}`
}

/**
 * The test files of `picked` with a test function, declared or inherited, whose name contains
 * `name`, as GUT's -gunit_test_name matches it, with a note saying so.
 *
 * @param ws - The checkout the test files are in
 * @param picked - The test files the run picked, by path under the checkout
 * @param name - The text a function's name must contain
 * @returns The files having one, and the note
 * @throws ToolError NO_TESTS when none has, naming the functions the files have
 */
function pickFunction(ws: Workspace, picked: readonly string[], name: string): FunctionPick {
  const functionsOf = scriptFunctions(ws)
  const files = picked.map((test) => ({ test, functions: functionsOf(test) }))
  const tests = files
    .filter(({ functions }) => functions.some((found) => found.includes(name)))
    .map(({ test }) => test)
  if (tests.length === 0)
    requireVerdict({ noun: 'test', cases: [] }, 'NO_TESTS', {
      note: `No test function whose name contains "${name}" is declared in the test files run or the scripts they extend; they have: ${namedFunctions(files)}.`,
    })
  const note = `ran the test functions whose names contain "${name}", in ${tests.length} of ${files.length} test files`
  return { tests, note }
}

/**
 * The test files to play, and the note saying how they were picked: each of `picked`, which must
 * lie inside the checkout, or given `testFunction`, those declaring a test function whose name
 * contains it, declared or inherited, which the note adds.
 *
 * @param ws - The checkout.
 * @param picked - What was picked.
 * @param options - Its options.
 * @param options.note - The note.
 * @param options.testFunction - The test function.
 * @returns The test files to play, and the note saying how they were picked.
 * @throws ToolError NO_TESTS when `testFunction` is given and no file has one
 */
export function chosenTests(
  ws: Workspace,
  picked: readonly string[],
  {
    note,
    testFunction,
  }: Readonly<{ note?: string | undefined; testFunction?: string | undefined }>,
): Readonly<{ tests: readonly string[]; note?: string }> {
  for (const test of picked) localPath(ws, test, true)
  if (testFunction === undefined) return { tests: picked, ...(note === undefined ? {} : { note }) }
  const chosen = pickFunction(ws, picked, testFunction)
  return { tests: chosen.tests, note: note === undefined ? chosen.note : `${note}; ${chosen.note}` }
}
