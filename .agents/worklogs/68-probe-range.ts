// Prints the text of a coverage build between two offsets. Usage: bun 68-probe-range.ts FILE START END
import { buildForCoverage } from '../../packages/vitest-setup/src/coverage-build.ts'

const [path, start, end] = process.argv.slice(2)
if (path === undefined) throw new Error('usage: 68-probe-range.ts FILE START END')
const { code } = await buildForCoverage(path)
console.log(JSON.stringify(code.slice(Number(start), Number(end))))
console.log(JSON.stringify(code.slice(Number(start) - 120, Number(start))))
