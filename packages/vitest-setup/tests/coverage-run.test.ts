// The shared setup end to end: a package's suite whose child process runs code no worker does,
// held to 100%, so the run passes only when the child's coverage counts.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, it } from 'vitest'

const demo = fileURLToPath(new URL('fixtures/demo', import.meta.url))
const vitest = join(fileURLToPath(new URL('..', import.meta.url)), 'node_modules/vitest/vitest.mjs')

it("counts a child process's coverage towards the 100% a suite must reach", () => {
  rmSync(join(demo, '.tmp'), { recursive: true, force: true })
  const run = Bun.spawnSync([process.execPath, '--bun', vitest, 'run', '--coverage'], {
    cwd: demo,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  expect({ exitCode: run.exitCode, stderr: run.stderr.toString() }).toMatchObject({ exitCode: 0 })
})
