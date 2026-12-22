// Reads what a run's Bun children wrote (child-coverage.ts) into Istanbul coverage of the sources.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createCoverageMap,
  type CoverageMap,
  type FileCoverageData,
} from '@vitest/istanbul-lib-coverage'
import astV8ToIstanbul from 'ast-v8-to-istanbul'
import { parseSync } from 'rolldown/utils'

import { isWhole, runsOf, type ChildRun } from './child-files.ts'
import { sourceMap } from './coverage-build.ts'

/**
 * Reads every child's coverage in `directory`, each script mapped through the build it ran.
 * @param directory - The folder the children wrote to; missing when no child ran.
 * @param included - Whether a source file counts towards the package's coverage.
 * @returns The children's coverage, by source file.
 */
export async function childReport(
  directory: string,
  included: (path: string) => boolean,
): Promise<CoverageMap> {
  const files = await readdir(directory).catch(() => [])
  const texts = await Promise.all(
    files.filter((file) => isWhole(file)).map((file) => readFile(join(directory, file), 'utf8')),
  )
  const runs = texts
    .flatMap((text): ChildRun[] => runsOf(JSON.parse(text)))
    .filter((run) => included(fileURLToPath(run.coverage.url)))
  const converted = await Promise.all(
    runs.map(({ coverage, code, map }) => {
      const path = fileURLToPath(coverage.url)
      return astV8ToIstanbul({
        code,
        sourceMap: sourceMap(path, map),
        ast: parseSync(path, code).program,
        coverage: { url: coverage.url, functions: coverage.functions },
      })
    }),
  )
  const report = createCoverageMap({})
  // The converter returns plain data, never its own FileCoverage instances
  const plain = converted
    .flatMap((data) => Object.values(data))
    .filter((file): file is FileCoverageData => !('data' in file))
  for (const file of plain) {
    report.addFileCoverage(file)
  }
  return report
}
