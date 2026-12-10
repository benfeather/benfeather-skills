// Prints a child coverage file's ranges for one source, each with the text of the build the child
// ran at its start. A top-level range that ends past the code means the offsets match no build.
// Usage: bun .agents/worklogs/121-raw-ranges.ts CHILD_JSON SOURCE
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { runsOf } from '../../packages/vitest-setup/src/child-files.ts'

const [file, sourceArg] = process.argv.slice(2)
if (file === undefined || sourceArg === undefined) throw new Error('usage: CHILD_JSON SOURCE')
const url = pathToFileURL(resolve(sourceArg)).href
const run = runsOf(JSON.parse(readFileSync(file, 'utf8'))).find((each) => each.coverage.url === url)
if (run === undefined) throw new Error(`no run of ${url}`)
const { code, coverage } = run
console.log(
  'code length',
  code.length,
  'top-level range end',
  coverage.functions[0]?.ranges[0]?.endOffset,
)
for (const fn of coverage.functions) {
  for (const [i, r] of fn.ranges.entries()) {
    const line = code.slice(0, r.startOffset).split('\n').length
    const text = code.slice(r.startOffset, r.startOffset + 40).replace(/\n/gu, '⏎')
    console.log(
      `${i === 0 ? 'F' : ' '} [${r.startOffset},${r.endOffset}) n=${r.count} L${line} ${text}`,
    )
  }
}
