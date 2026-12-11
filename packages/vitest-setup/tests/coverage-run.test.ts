// The shared setup end to end: a package's suite whose child process runs code no worker does,
// held to 100%, so the run passes only when the child's coverage counts.
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, it } from 'vitest'

const demo = fileURLToPath(new URL('fixtures/demo', import.meta.url))
const vitest = join(fileURLToPath(new URL('..', import.meta.url)), 'node_modules/vitest/vitest.mjs')

const runDemo = (env: Record<string, string> = {}) => {
  rmSync(join(demo, '.tmp'), { recursive: true, force: true })
  return Bun.spawnSync([process.execPath, '--bun', vitest, 'run', '--coverage'], {
    cwd: demo,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

it("counts a child process's coverage towards the 100% a suite must reach", () => {
  const run = runDemo()
  expect({ exitCode: run.exitCode, stderr: run.stderr.toString() }).toMatchObject({ exitCode: 0 })
})

// fallow reads the report, so a suite with a failing test that wrote none would be scored on
// estimated coverage
it('writes the coverage report of a suite whose test fails, and still fails the run', () => {
  const run = runDemo({ DEMO_FAIL: '1' })
  expect(run.exitCode).not.toBe(0)
  expect(existsSync(join(demo, '.tmp/coverage/coverage-final.json'))).toBe(true)
})
