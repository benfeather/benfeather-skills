// Prints the functions of one file as the child coverage in a folder maps them, and as a
// coverage-final.json maps them. Usage: bun 68-probe-fnmap.ts DIRECTORY FILE FINAL_JSON
import { readFileSync } from 'node:fs'

import { childReport } from '../../packages/vitest-setup/src/child-report.ts'

const [directory, file, final] = process.argv.slice(2)
if (directory === undefined || file === undefined || final === undefined) throw new Error('usage')
const child = (await childReport(directory, (path) => path === file)).fileCoverageFor(file).toJSON()
const show = (data: {
  fnMap: Record<string, { name: string; decl: unknown; loc: unknown }>
  f: Record<string, number>
}) => {
  for (const [key, fn] of Object.entries(data.fnMap))
    console.log(data.f[key], fn.name, JSON.stringify(fn.decl), JSON.stringify(fn.loc))
}
show(child as never)
console.log('--- final')
show(JSON.parse(readFileSync(final, 'utf8'))[file])
