// The files a test run's Bun children write their coverage to, which the provider reads at the
// run's end: where they go, which sources they cover, and what each holds.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Profiler } from 'node:inspector'

/** The variable that tells child-coverage.ts where to write; unset, it writes nothing. */
export const childCoverageVariable = 'BUN_CHILD_COVERAGE'

/** The files whose coverage counts: a package's own sources, never a dependency's. */
export const measured = /^(?!.*\/node_modules\/).*\/src\/.+\.ts$/u

/**
 * The folder a package's Bun children write their coverage to.
 * @param root - The package's folder, Vitest's root.
 * @returns The folder, beside the package's coverage report.
 */
export const childCoverageDirectory = (root: string): string => join(root, '.tmp', 'child-coverage')

const isScript = (value: unknown): value is Profiler.ScriptCoverage =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'url') === 'string' &&
  Array.isArray(Reflect.get(value, 'functions'))

/**
 * Reads the scripts out of a `Profiler.takePreciseCoverage` result, or a child's file of one.
 * @param taken - The result, parsed.
 * @returns Its script coverages.
 */
export function scriptsOf(taken: unknown): Profiler.ScriptCoverage[] {
  const result: unknown =
    typeof taken === 'object' && taken !== null ? Reflect.get(taken, 'result') : undefined
  if (!Array.isArray(result) || !result.every((script) => isScript(script))) {
    throw new TypeError('a coverage result holds no list of script coverages')
  }
  return result
}

/**
 * Writes a child's coverage of the files it ran as their coverage builds into the run's folder, a
 * file per child. Any other script's offsets would not match the build the provider maps through.
 * @param directory - The run's folder.
 * @param taken - The child's `Profiler.takePreciseCoverage` result.
 * @param built - The URL of each file the child ran as its coverage build.
 */
export function writeChildCoverage(
  directory: string,
  taken: unknown,
  built: ReadonlySet<string>,
): void {
  const own = scriptsOf(taken).filter((script) => built.has(script.url))
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, `${process.pid}-${Date.now()}.json`),
    JSON.stringify({ result: own }),
  )
}
