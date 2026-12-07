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
import type { Profiler } from 'node:inspector'

import { scriptsOf } from './child-files.ts'
import { buildForCoverage, type CoverageBuild } from './coverage-build.ts'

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
  const texts = await Promise.all(files.map((file) => readFile(join(directory, file), 'utf8')))
  const scripts = texts
    .flatMap((text): Profiler.ScriptCoverage[] => scriptsOf(JSON.parse(text)))
    .filter((script) => included(fileURLToPath(script.url)))
  const builds = new Map<string, Promise<CoverageBuild>>()
  const buildOf = (path: string): Promise<CoverageBuild> => {
    const build = builds.get(path) ?? buildForCoverage(path)
    builds.set(path, build)
    return build
  }
  const converted = await Promise.all(
    scripts.map(async (script) => {
      const { code, map } = await buildOf(fileURLToPath(script.url))
      return astV8ToIstanbul({
        code,
        sourceMap: map,
        ast: parseSync(fileURLToPath(script.url), code).program,
        coverage: { url: script.url, functions: script.functions },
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
