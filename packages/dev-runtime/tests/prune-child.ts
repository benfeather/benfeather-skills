// A process that prunes the pools at a given moment, so several race each other: exits 1, printing
// the error, should prunePools throw.

import { prunePools } from '../src/index.ts'

const at = Number(process.argv[2])
await Bun.sleep(Math.max(0, at - Date.now()))
try {
  prunePools()
} catch (error) {
  console.error(error)
  process.exit(1)
}
