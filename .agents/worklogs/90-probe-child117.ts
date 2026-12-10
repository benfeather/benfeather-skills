// Prints the child coverage entries near cli.ts:117 for one child coverage folder.
import { childReport } from '../../packages/vitest-setup/src/child-report.ts'
const dir = process.argv[2] ?? ''
const report = await childReport(dir, (p: string) => p.endsWith('/blender-cli/src/cli.ts'))
for (const file of report.files()) {
  const d = report.fileCoverageFor(file).data
  for (const [k, r] of Object.entries(d.statementMap)) {
    if (r.start.line >= 104 && r.start.line <= 118)
      console.log('s', k, JSON.stringify(r.start), JSON.stringify(r.end), d.s[k])
  }
}
