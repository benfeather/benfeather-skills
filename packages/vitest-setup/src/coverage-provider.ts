// Vitest's V8 provider, taught to add the coverage child-coverage.ts records in Bun children.
import { rm } from 'node:fs/promises'

import { V8CoverageProvider } from '@vitest/coverage-v8/dist/provider.js'
import type { CoverageMap } from '@vitest/istanbul-lib-coverage'
import type { ReportContext } from 'vitest/node'

import { childCoverageDirectory } from './child-files.ts'
import { childReport } from './child-report.ts'
import { projectCoverage } from './project-coverage.ts'

/**
 * The run's coverage is the test workers' (Vitest's own) with each Bun child's added, file by
 * file, through projectCoverage.
 */
export class BunChildCoverageProvider extends V8CoverageProvider {
  /**
   * Clears the last run's reports, the children's with them.
   * @param clean - Whether to clear them; Vitest's option.
   */
  override async clean(clean = true): Promise<void> {
    await super.clean(clean)
    if (clean) {
      await rm(childCoverageDirectory(this.ctx.config.root), { recursive: true, force: true })
    }
  }

  /**
   * Gathers the run's coverage, the children's included.
   * @param context - Which tests ran.
   * @returns The run's coverage.
   */
  override async generateCoverage(context: ReportContext): Promise<CoverageMap> {
    const coverage = await super.generateCoverage(context)
    const children = await childReport(childCoverageDirectory(this.ctx.config.root), (path) =>
      this.isIncluded(path),
    )
    for (const file of children.files()) {
      const child = children.fileCoverageFor(file).data
      if (coverage.files().includes(file)) {
        const workers = coverage.fileCoverageFor(file)
        workers.data = projectCoverage(workers.data, child)
      } else {
        coverage.addFileCoverage(child)
      }
    }
    return coverage
  }
}
