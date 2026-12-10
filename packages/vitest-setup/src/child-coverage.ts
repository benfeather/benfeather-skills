// A Bun preload that records the coverage of a test's child processes, which neither Vitest nor
// Bun records: the shared config passes it to every Bun child through BUN_OPTIONS. Each measured
// file runs as its coverage build, and at exit the child writes its coverage, with each build it
// ran, to the folder BUN_CHILD_COVERAGE names. Without that variable it does nothing. Bun loads a
// preload before any plugin, so this file is the one the suites cannot measure;
// tests/coverage-run.test.ts runs it.
import { Session } from 'node:inspector'
import { pathToFileURL } from 'node:url'

import { childCoverageVariable, measured, writeChildCoverage } from './child-files.ts'
import { buildForCoverage, type CoverageBuild } from './coverage-build.ts'

// oxlint-disable-next-line node/no-process-env -- the variable is how the run asks a child for coverage
const directory = process.env[childCoverageVariable]

if (directory !== undefined && directory !== '') {
  const built = new Map<string, CoverageBuild>()
  Bun.plugin({
    name: 'child-coverage',
    setup(build) {
      build.onLoad({ filter: measured }, async (args) => {
        const coverageBuild = await buildForCoverage(args.path)
        built.set(pathToFileURL(args.path).href, coverageBuild)
        return { contents: coverageBuild.code, loader: 'js' }
      })
    },
  })
  const session = new Session()
  session.connect()
  session.post('Profiler.enable')
  session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
  // Bun answers a post without a callback at once, so the exit handler can still write.
  process.on('exit', () => {
    // oxlint-disable-next-line typescript/no-confusing-void-expression -- Node's types give a post without a callback no result; Bun's returns the protocol's
    writeChildCoverage(directory, session.post('Profiler.takePreciseCoverage'), built)
  })
}
