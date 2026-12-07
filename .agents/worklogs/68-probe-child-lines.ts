// Prints the line counts the child coverage in a folder gives one file.
// Usage: bun 68-probe-child-lines.ts DIRECTORY FILE
import { childReport } from '../../packages/vitest-setup/src/child-report.ts'

const [directory, file] = process.argv.slice(2)
if (directory === undefined || file === undefined) throw new Error('usage: DIRECTORY FILE')
const report = await childReport(directory, (path) => path === file)
console.log(JSON.stringify(report.fileCoverageFor(file).getLineCoverage()))
