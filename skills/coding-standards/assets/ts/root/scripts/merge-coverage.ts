// Merges each package's Istanbul report into the one file fallow's `health.coverage` reads.
import { Glob } from 'bun'

const merged = {}
for await (const report of new Glob('packages/*/.tmp/coverage/coverage-final.json').scan()) {
  Object.assign(merged, await Bun.file(report).json())
}
await Bun.write('.tmp/coverage/coverage-final.json', JSON.stringify(merged))
