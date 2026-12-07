// Prints the tail of a file's coverage build, to see what the child runs. Usage: bun 68-probe-build.ts FILE
import { buildForCoverage } from '../../packages/vitest-setup/src/coverage-build.ts'

const [path] = process.argv.slice(2)
if (path === undefined) throw new Error('usage: 68-probe-build.ts FILE')
const { code } = await buildForCoverage(path)
console.log(code.slice(Math.max(0, code.length - 900)))
