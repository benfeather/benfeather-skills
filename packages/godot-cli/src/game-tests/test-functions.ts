// The test files a play runs: those picked, each inside the checkout, and with test --test only
// those declaring a test function whose name contains it.

import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { localPath } from '../core/context.ts'
import { requireVerdict } from '../verdict/verdict.ts'

/** A test file by its path under the checkout, with its source. */
type TestSource = Readonly<{ test: string; source: string }>

/** The test files a function's name picks, and the note saying how they were picked. */
type FunctionPick = Readonly<{ tests: readonly string[]; note: string }>

/** How many declared functions a refusal names before it counts the rest. */
const MAX_NAMED = 40

/**
 * The test functions `source` declares, as GUT collects them: each `func test_…`, inner classes'
 * too.
 */
function declaredFunctions(source: string): string[] {
  return [...source.matchAll(/^\s*func\s+(test_\w*)\s*\(/gmu)].flatMap(([, name]) =>
    name === undefined ? [] : [name],
  )
}

/**
 * Each declared function as `<file>.<function>`, the first MAX_NAMED of them and a count of the
 * rest.
 */
function namedFunctions(files: readonly TestSource[]): string {
  const all = files.flatMap(({ test, source }) =>
    declaredFunctions(source).map((name) => `${basename(test, '.gd')}.${name}`),
  )
  if (all.length === 0) return 'none'
  const more = all.length > MAX_NAMED ? `, … ${all.length - MAX_NAMED} more` : ''
  return `${all.slice(0, MAX_NAMED).join(', ')}${more}`
}

/**
 * The test files of `picked` that declare a function whose name contains `name`, as GUT's
 * -gunit_test_name matches it, with a note saying so.
 *
 * @param root - The checkout the test files are in
 * @param picked - The test files the run picked, by path under root
 * @param name - The text a function's name must contain
 * @returns The files declaring one, and the note
 * @throws ToolError NO_TESTS when none does, naming the functions the files declare
 */
function pickFunction(root: string, picked: readonly string[], name: string): FunctionPick {
  const files = picked.map((test) => ({ test, source: readFileSync(join(root, test), 'utf8') }))
  const tests = files
    .filter(({ source }) => declaredFunctions(source).some((declared) => declared.includes(name)))
    .map(({ test }) => test)
  if (tests.length === 0)
    requireVerdict({ noun: 'test', cases: [] }, 'NO_TESTS', {
      note: `No test function whose name contains "${name}" is declared in the test files run; they declare: ${namedFunctions(files)}.`,
    })
  const note = `ran the test functions whose names contain "${name}", in ${tests.length} of ${files.length} test files`
  return { tests, note }
}

/**
 * The test files to play, and the note saying how they were picked: each of `picked`, which must
 * lie inside the checkout, or given `testFunction`, those declaring a test function whose name
 * contains it, which the note adds.
 *
 * @throws ToolError NO_TESTS when `testFunction` is given and no file declares one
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
  const chosen = pickFunction(ws.root, picked, testFunction)
  return { tests: chosen.tests, note: note === undefined ? chosen.note : `${note}; ${chosen.note}` }
}
