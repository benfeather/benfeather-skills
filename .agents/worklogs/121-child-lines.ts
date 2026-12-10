// Runs a source file as a Bun child under the child-coverage preload, then prints which lines of
// it childReport counts as hit, and the raw function ranges Bun reported for one function.
// Usage: bun .agents/worklogs/121-child-lines.ts SOURCE FUNCTION_NAME [ARGS...]
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { childReport } from '../../packages/vitest-setup/src/child-report.ts'

const [sourceArg, fnName, ...args] = process.argv.slice(2)
if (sourceArg === undefined || fnName === undefined)
  throw new Error('usage: SOURCE FUNCTION [ARGS]')
const source = resolve(sourceArg)
const directory = mkdtempSync(join(tmpdir(), '121-child-'))
const preload = resolve(import.meta.dirname, '../../packages/vitest-setup/src/child-coverage.ts')
const child = Bun.spawnSync([process.execPath, '--preload', preload, source, ...args], {
  env: { ...process.env, BUN_CHILD_COVERAGE: directory },
})
console.log('exit', child.exitCode, child.stdout.toString().slice(0, 80).replace(/\n/gu, ' '))
for (const file of readdirSync(directory)) {
  const taken = JSON.parse(readFileSync(join(directory, file), 'utf8')) as {
    result: { url: string; functions: { functionName: string; ranges: unknown[] }[] }[]
  }
  for (const script of taken.result.filter((s) =>
    s.url.endsWith(sourceArg.split('/').at(-1) ?? ''),
  )) {
    for (const fn of script.functions.filter((f) => f.functionName === fnName)) {
      console.log('raw', fn.functionName, JSON.stringify(fn.ranges))
    }
  }
}
const report = await childReport(directory, (path) => path === source)
const lines = report.fileCoverageFor(source).getLineCoverage()
console.log(
  'hit',
  Object.entries(lines)
    .filter(([, n]) => n > 0)
    .map(([l]) => l)
    .join(','),
)
console.log(
  'missed',
  Object.entries(lines)
    .filter(([, n]) => n === 0)
    .map(([l]) => l)
    .join(','),
)
