// Probe for #103: copy into packages/evals/tests/ and run under a CPU quota; prints each phase's
// time and every command grading spawns, with its time.
import { writeFileSync } from 'node:fs'
import { cp, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { it } from 'vitest'

import type { Exec } from '../src/exec.ts'
import { gradeFixture } from '../src/grade-fixture.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { fakeGradingContext } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, TASKS } from './harness-fixtures.ts'

it('probe', { timeout: 60_000 }, async () => {
  const lines: string[] = []
  const t0 = performance.now()
  const lap = (what: string) => lines.push(`${(performance.now() - t0).toFixed(0)}ms ${what}`)
  const context = fakeGradingContext()
  const exec: Exec = async (command, options) => {
    const start = performance.now()
    const result = await context.exec(command, options)
    lines.push(`  ${(performance.now() - start).toFixed(0)}ms ${command.slice(0, 3).join(' ')}`)
    return result
  }
  const work = await mkdtemp(join(tmpdir(), 'probe-'))
  const dir = join(work, 'synthetic-greet')
  await cp(join(TASKS, 'synthetic-greet'), dir, { recursive: true })
  const fixture = await loadFixture(dir, exec)
  lap('loadFixture')
  await writeFakeRuns(join(work, 'runs'), fixture, [
    { condition: 'none', diff: GREET_FIX },
    { condition: 'none', diff: GREET_FIX },
    { condition: 'mine', skills: ['tidy'], diff: GREET_FIX },
  ])
  lap('writeFakeRuns')
  await gradeFixture(fixture, join(work, 'runs'), { ...context, exec })
  lap('gradeFixture')
  writeFileSync('/tmp/103-probe.txt', lines.join('\n'))
})
