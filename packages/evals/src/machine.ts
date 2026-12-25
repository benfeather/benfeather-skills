import { availableParallelism, hostname, loadavg } from 'node:os'

import { spawnExec } from './exec.ts'
import type { RecordedContext } from './run-fixture.ts'
import { bubblewrapSeal } from './seal.ts'

/** This machine: its commands, clock, environment and load, and the seal it can put on an agent. */
export const machine: RecordedContext = {
  exec: spawnExec,
  now: () => new Date(),
  parentEnv: Bun.env,
  seal: bubblewrapSeal(process.platform),
  host: () => ({ name: hostname(), cores: availableParallelism(), load: loadavg() }),
}
