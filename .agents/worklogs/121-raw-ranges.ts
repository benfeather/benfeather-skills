// Prints a child coverage file's ranges for one source, each with the build's text at its start.
// Usage: bun .agents/worklogs/121-raw-ranges.ts CHILD_JSON SOURCE
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { buildForCoverage } from '../../packages/vitest-setup/src/coverage-build.ts'

const [file, sourceArg] = process.argv.slice(2)
if (file === undefined || sourceArg === undefined) throw new Error('usage: CHILD_JSON SOURCE')
const source = resolve(sourceArg)
const { code } = await buildForCoverage(source)
const taken = JSON.parse(readFileSync(file, 'utf8')) as {
  result: {
    url: string
    functions: {
      functionName: string
      isBlockCoverage: boolean
      ranges: { startOffset: number; endOffset: number; count: number }[]
    }[]
  }[]
}
const script = taken.result.find((s) => s.url === pathToFileURL(source).href)
console.log('code length', code.length, 'functions', script?.functions.length)
for (const fn of script?.functions ?? []) {
  for (const [i, r] of fn.ranges.entries()) {
    const line = code.slice(0, r.startOffset).split('\n').length
    const text = code.slice(r.startOffset, r.startOffset + 40).replace(/\n/gu, '⏎')
    console.log(
      `${i === 0 ? 'F' : ' '} ${fn.functionName || '(anon)'} [${r.startOffset},${r.endOffset}) n=${r.count} L${line} ${text}`,
    )
  }
}
