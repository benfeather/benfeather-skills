// Prints the offset of each given text in a file's coverage build, and the build's length.
// Usage: bun 68-probe-offset.ts FILE TEXT...
import { buildForCoverage } from '../../packages/vitest-setup/src/coverage-build.ts'

const [path, ...texts] = process.argv.slice(2)
if (path === undefined) throw new Error('usage: 68-probe-offset.ts FILE TEXT...')
const { code } = await buildForCoverage(path)
console.log('length', code.length)
for (const text of texts) console.log(code.indexOf(text), JSON.stringify(text))
